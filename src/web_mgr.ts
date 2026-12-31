'use strict';

import type * as utils from '@iobroker/adapter-core';
import * as os from 'node:os';
import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';

type WebConfig = {
	webInstance: string;
	webPort: number;
};

export class WebManager {
	private readonly adapter: InstanceType<typeof utils.Adapter>;
	private readonly config: WebConfig;

	private server?: HttpServer;
	private io?: SocketIOServer;

	private subscriptions = new Map<string, Set<string>>();

	public constructor(adapter: InstanceType<typeof utils.Adapter>) {
		this.adapter = adapter;
		this.config = adapter.config as unknown as WebConfig;
	}

	/**
	 * Starts the web manager
	 *
	 * @returns void
	 */
	public async start(): Promise<void> {
		try {
			// Interner Webserver ausgewählt
			if (this.config.webInstance === 'internal') {
				this.adapter.log.info('[WebManager] Interner Webserver ausgewählt.');

				await this.startOwnServer();

				const host = this.getHostAddress();
				const url = `http://${host}:${this.config.webPort}/airquality.html`;

				await this.createUrlState(url);

				this.adapter.log.info(`[WebManager] Webseite: ${url}`);
				return;
			}

			// Gewählte Web-Instanz ermitteln
			const instanceId = `system.adapter.${this.config.webInstance}`;

			const webInstance = await this.adapter.getForeignObjectAsync(instanceId);

			if (!webInstance) {
				throw new Error(`Die ausgewählte Web-Instanz ${this.config.webInstance} wurde nicht gefunden.`);
			}

			const native = webInstance.native;

			const host = this.getHostAddress();
			const webPath = this.getWebPath(native);

			const protocol = native.secure ? 'https' : 'http';
			const url = `${protocol}://${host}:${native.port}${webPath}`;

			this.adapter.log.info(
				`[WebManager] Web-Konfiguration: ${JSON.stringify({
					rootPath: native.rootPath,
					port: native.port,
					secure: native.secure,
					bind: native.bind,
					publicUrl: native.publicUrl,
				})}`,
			);

			await this.createUrlState(url);
			await this.installWebPage();

			this.adapter.log.info(`[WebManager] Installierter Webpfad: ${webPath}`);

			this.adapter.log.info(`[WebManager] Webseite: ${url}`);
		} catch (error) {
			this.adapter.log.error(`[WebManager] Fehler beim Start: ${String(error)}`);
		}
	}

	private async startOwnServer(): Promise<void> {
		const http = await import('node:http');

		const server = http.createServer(async (req, res) => {
			const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
			this.adapter.log.info(`[WebManager] HTTP-Anfrage: ${req.method} ${req.url}`);

			// Socket.IO-Anfragen übernimmt der Socket.IO-Server.
			if (pathname.startsWith('/socket.io/')) {
				return;
			}

			// ioBroker-Objektabfrage bereitstellen
			if (pathname.startsWith('/object/')) {
				try {
					const pattern = decodeURIComponent(pathname.substring('/object/'.length));

					const folders = await this.adapter.getForeignObjectsAsync(pattern, 'folder');
					const devices = await this.adapter.getForeignObjectsAsync(pattern, 'device');
					const channels = await this.adapter.getForeignObjectsAsync(pattern, 'channel');
					const states = await this.adapter.getForeignObjectsAsync(pattern, 'state');

					const objects = [
						...Object.values(folders),
						...Object.values(devices),
						...Object.values(channels),
						...Object.values(states),
					];

					res.writeHead(200, {
						'Content-Type': 'application/json; charset=utf-8',
						'Cache-Control': 'no-store',
					});

					res.end(JSON.stringify(objects));
				} catch (error) {
					this.adapter.log.error(`[WebManager] Objektabfrage fehlgeschlagen: ${String(error)}`);

					res.writeHead(500);
					res.end(JSON.stringify({ error: String(error) }));
				}

				return;
			}

			// ioBroker-State-Abfrage bereitstellen
			if (pathname.startsWith('/state/')) {
				try {
					const stateId = decodeURIComponent(pathname.substring('/state/'.length));

					const state = await this.adapter.getForeignStateAsync(stateId);

					if (state === null) {
						res.writeHead(404);
						res.end(JSON.stringify({ error: 'State not found' }));
						return;
					}

					res.writeHead(200, {
						'Content-Type': 'application/json; charset=utf-8',
						'Cache-Control': 'no-store',
					});

					res.end(JSON.stringify(state));
				} catch (error) {
					this.adapter.log.error(`[WebManager] State-Abfrage fehlgeschlagen: ${String(error)}`);

					res.writeHead(500);
					res.end(JSON.stringify({ error: String(error) }));
				}

				return;
			}

			// Nur die eigentliche Webseite ausliefern.
			if (pathname !== '/' && pathname !== '/airquality.html') {
				res.writeHead(404);
				res.end('Not Found');
				return;
			}

			// HTML-Datei bereitstellen
			try {
				const fs = await import('node:fs/promises');
				const fileName = `${this.adapter.adapterDir}/www/airquality.html`;
				const content = await fs.readFile(fileName);

				res.writeHead(200, {
					'Content-Type': 'text/html; charset=utf-8',
				});

				res.end(content);
			} catch (error) {
				this.adapter.log.error(`[WebManager] Fehler beim Lesen der Webseite: ${String(error)}`);

				res.writeHead(500);
				res.end('Internal Server Error');
			}
		});

		// Socket.IO initialisieren
		this.io = new SocketIOServer(server);
		/*
    this.io.on('connection', (socket) => {
        this.adapter.log.info(
            `[WebManager] Socket-Client verbunden: ${socket.id}`,
        );
    });
*/
		// Änderungen abonnierter Datenpunkte an Browser weiterleiten
		this.adapter.on('stateChange', (id, state) => {
			const clients = this.subscriptions.get(id);

			if (!clients) {
				return;
			}

			for (const clientId of clients) {
				this.io?.to(clientId).emit('stateChange', id, state);
			}
		});

		// Browserverbindungen verwalten
		this.io.on('connection', socket => {
			this.adapter.log.info(`[WebManager] Socket-Client verbunden: ${socket.id}`);

			// Datenpunkt abonnieren
			socket.on('subscribe', async (stateId: string) => {
				if (typeof stateId !== 'string' || !stateId) {
					return;
				}

				let clients = this.subscriptions.get(stateId);

				if (!clients) {
					clients = new Set<string>();
					this.subscriptions.set(stateId, clients);

					this.adapter.subscribeForeignStates(stateId);
				}

				clients.add(socket.id);

				this.adapter.log.debug(`[WebManager] Subscribe: ${stateId} (${socket.id})`);
			});

			// Datenpunkt abbestellen
			socket.on('unsubscribe', async (stateId: string) => {
				const clients = this.subscriptions.get(stateId);

				if (!clients) {
					return;
				}

				clients.delete(socket.id);

				if (clients.size === 0) {
					this.subscriptions.delete(stateId);
					this.adapter.unsubscribeForeignStates(stateId);
				}
			});

			// Beim Trennen alle Abonnements dieses Browsers entfernen
			socket.on('disconnect', async () => {
				for (const [stateId, clients] of this.subscriptions) {
					clients.delete(socket.id);

					if (clients.size === 0) {
						this.subscriptions.delete(stateId);
						this.adapter.unsubscribeForeignStates(stateId);
					}
				}

				this.adapter.log.info(`[WebManager] Socket-Client getrennt: ${socket.id}`);
			});
		});

		//
		// HTTP-Server starten
		server.listen(this.config.webPort, () => {
			this.adapter.log.info(`[WebManager] Eigener Webserver gestartet auf Port ${this.config.webPort}`);
		});

		server.on('error', error => {
			this.adapter.log.error(`[WebManager] HTTP-Server-Fehler: ${error.message}`);
		});

		this.server = server;
	}

	/**
	 * Installs the web page for the adapter
	 *
	 * @returns void
	 */
	private async installWebPage(): Promise<void> {
		try {
			const fileName = 'airquality.html';
			const sourcePath = `${this.adapter.adapterDir}/www/${fileName}`;
			const fs = await import('node:fs/promises');

			const content = await fs.readFile(sourcePath);

			await this.adapter.writeFileAsync('web', fileName, content);

			this.adapter.log.info(`[installWebPage] Website provided: ${fileName}`);
		} catch (error) {
			this.adapter.log.error(`[installWebPage] Error while providing the website: ${String(error)}`);
		}
	}

	/**
	 * Creates a state to store the URL of the web page
	 *
	 * @param url - The URL of the web page
	 * @returns void
	 */
	private async createUrlState(url: string): Promise<void> {
		await this.adapter.setObjectNotExistsAsync('Web', {
			type: 'channel',
			common: {
				name: {
					en: 'interactive chart',
					de: 'interaktiver Chart',
					ru: 'интерактивная диаграмма',
					pt: 'carta interativa',
					nl: 'interactieve kaart',
					fr: 'carte interactive',
					it: 'grafico interattivo',
					es: 'gráfico interactivo',
					pl: 'wykres interaktywny',
					uk: 'інтерактивна діаграма',
					'zh-cn': '交互式图表',
				},
			},
			native: {},
		});

		await this.adapter.setObjectNotExistsAsync('Web.URL', {
			type: 'state',
			common: {
				name: {
					en: 'website',
					de: 'Webseite',
					ru: 'Веб-сайт',
					pt: 'local na rede Internet',
					nl: 'website',
					fr: 'site web',
					it: 'sito',
					es: 'sitio web',
					pl: 'witryna',
					uk: 'веб-сайті',
					'zh-cn': '网站',
				},

				type: 'string',
				role: 'url',
				read: true,
				write: false,
			},
			native: {},
		});
		await this.adapter.setState('Web.URL', url, true);
	}

	/**
	 * Gets the local IPv4 address of the host machine
	 *
	 * @returns string - The local IPv4 address
	 */
	private getHostAddress(): string {
		const interfaces = os.networkInterfaces();

		for (const addresses of Object.values(interfaces)) {
			for (const address of addresses ?? []) {
				if (address.family === 'IPv4' && !address.internal) {
					return address.address;
				}
			}
		}

		throw new Error('Keine lokale IPv4-Adresse gefunden.');
	}
	/**
	 * Gets the web path for the adapter's web page
	 *
	 * @param native - The native configuration of the web instance
	 * @returns string - The web path
	 */
	private getWebPath(native: any): string {
		const rootPath = (native.rootPath || '').replace(/^\/|\/$/g, '');

		return `/${[rootPath, 'web', 'airquality.html'].filter(Boolean).join('/')}`;
	}
}
