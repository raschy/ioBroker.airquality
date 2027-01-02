'use strict';
/*
 * Created with @iobroker/create-adapter v2.6.5
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
// Load your modules here, e.g.:
import * as utils from '@iobroker/adapter-core';
import { WebManager } from './web_mgr';
import {
	getComponents,
	getMeasurements,
	getMeasurementsComp,
	getMeasurements24h,
	getStations,
	formatUbaMeasurementTime,
} from './lib/api_calls';

class Airquality extends utils.Adapter {
	public constructor(options: Partial<utils.AdapterOptions> = {}) {
		super({
			...options,
			name: 'airquality',
			useFormatDate: true,
		});
		this.on('ready', this.onReady.bind(this));
		this.on('message', this.onMessage.bind(this));
		this.on('unload', this.onUnload.bind(this));
	}
	stationList: Stations = {};
	components: Components = {};
	private webManager?: WebManager;
	private numberOfElements: number = 0;
	private retryCount: number = 0;
	private readonly retryDelay: number = 2;
	private readonly maxRetries: number = 5;
	private timeoutId: any;

	/**
	 * Is called when databases are connected and adapter received configuration.
	 */
	private async onReady(): Promise<void> {
		this.log.debug('Adapter startet ...');
		this.log.info(`[DEBUG] __dirname=${__dirname}, adapterDir=${this.adapterDir}`);
		// Installation Website
		this.webManager = new WebManager(this);
		await this.webManager.start();

		await this.delay(Math.floor(Math.random() * 10000 + 10)); // delay start for 10-20 seconds
		//
		try {
			this.stationList = await getStations();
		} catch (err: unknown) {
			this.log.error(`[onReady] Error when calling getStations: ${JSON.stringify(err)}`);
		}

		try {
			this.components = await getComponents();
		} catch (err: unknown) {
			this.log.error(`[onReady] Error when calling getComponents: ${JSON.stringify(err)}`);
		}

		if (this.config.stations.length == 0) {
			this.log.info('[onReady] No stations specified');
			// if no station is selected in config
			const home: Home = this.getLocation();
			if (home.lat > 0) {
				const nearestStationIdx: number = this.findNearestStation(home, this.stationList);
				this.log.info(`[onReady] nearest Station Index: ${nearestStationIdx}`);
				await this.writeStationToConfig(this.stationList[nearestStationIdx].code);
			}
		}

		await this.controller();
	}

	/**
	 * Handles incoming messages from other adapters or the ioBroker system.
	 *
	 * @param obj The message object containing command and callback information.
	 * @returns A promise resolving when the message is handled.
	 */
	private async onMessage(obj: any): Promise<void> {
		//Debugging: Log the received message for debugging purposes
		this.log.info(
			`[onMessage] Nachricht empfangen: ${JSON.stringify({
				command: obj?.command,
				from: obj?.from,
				callback: !!obj?.callback,
			})}`,
		);

		if (!obj.callback) {
			return;
		}

		// Hier ermitteln wir später die Web-Instanzen.

		if (obj.command === 'getWebInstances') {
			const result = await this.getObjectViewAsync('system', 'instance', {
				startkey: 'system.adapter.web.',
				endkey: 'system.adapter.web.\u9999',
			});

			const options = result.rows.map(row => ({
				value: row.id.replace('system.adapter.', ''),
				label: row.id.replace('system.adapter.', ''),
			}));

			options.unshift({ value: 'internal', label: 'Interner Webserver' });

			this.sendTo(obj.from, obj.command, options, obj.callback);
		}
	}

	/**
	 * Controller function to manage the data retrieval and processing workflow.
	 *
	 * @returns void
	 */
	private async controller(): Promise<void> {
		this.log.debug('[controller] Start controller');

		let result: unknown;

		// 1. Daten abrufen
		try {
			result = await this.worker();

			if (!result) {
				throw new Error('No data received.');
			}
		} catch (err: unknown) {
			this.retryCount++;

			// Bis zu fünf Wiederholungen nach dem ersten Versuch
			if (this.retryCount <= this.maxRetries) {
				this.log.warn(
					`[controller] Retrieval failed (retry ${this.retryCount}/${this.maxRetries}): ${String(err)}`,
				);
				this.log.info(`[controller] New attempt in ${this.retryDelay} minutes...`);

				this.timeoutId = this.setTimeout(() => {
					this.timeoutId = undefined;
					void this.controller();
				}, this.retryDelay * 60_000);

				return;
			}

			this.log.error(`[controller] Retrieval failed after ${this.retryCount} retries: ${String(err)}`);

			this.retryCount = 0;
			this.scheduleNextRun();
			return;
		}

		// 2. Daten erfolgreich abgerufen
		this.log.debug(`[controller] Data retrieved: ${JSON.stringify(result)}`);

		try {
			await this.setState('info.lastUpdate', {
				val: Date.now(),
				ack: true,
			});
		} catch (err: unknown) {
			this.log.error(`[controller] Data processing failed: ${String(err)}`);

			this.retryCount = 0;
			this.scheduleNextRun();
			return;
		}

		this.retryCount = 0;
		this.log.info('[controller] Data retrieved successfully.');

		// 3. Nächsten regulären Abruf einplanen
		this.scheduleNextRun();
	}

	/**
	 * Schedules the next regular data retrieval at minute 2 of the next hour.
	 */
	private scheduleNextRun(): void {
		const now = new Date();
		const nextRun = new Date(now);

		nextRun.setSeconds(0, 0);
		nextRun.setMinutes(2);

		if (nextRun <= now) {
			nextRun.setHours(nextRun.getHours() + 1);
		}

		const delay = nextRun.getTime() - now.getTime();
		this.log.info(`[controller] Next regular retrieval at ${nextRun.toLocaleTimeString('de-DE')}`);

		this.timeoutId = this.setTimeout(() => {
			this.timeoutId = undefined;
			void this.controller();
		}, delay);
	}

	/**
	 * Controller function to manage the data retrieval and processing workflow.
	 *
	 * @returns void
	 */
	private async _controller(): Promise<void> {
		this.log.debug('[controller] Start controller');

		let result: unknown;

		// 1. Daten abrufen
		try {
			result = await this.worker();

			if (!result) {
				throw new Error('No data received.');
			}
		} catch (err: unknown) {
			this.retryCount++;

			if (this.retryCount < this.maxRetries) {
				this.log.warn(
					`[controller] Retrieval failed (attempt ${this.retryCount}/${this.maxRetries}): ${String(err)}`,
				);
				this.log.info(`[controller] New attempt in ${this.retryDelay} minutes...`);
				this.timeoutId = this.setTimeout(() => {
					this.timeoutId = undefined;
					void this.controller();
				}, this.retryDelay * 60_000);
				return;
			}

			this.log.error(`[controller] Retrieval failed after ${this.retryCount} attempts: ${String(err)}`);
			//this.stopAdapter();
			this.retryCount = 0;
			this.timeoutId = this.setTimeout(() => {
				this.timeoutId = undefined;
				void this.controller();
			}, 60 * 60_000);
			return;
		}

		// 2. Daten erfolgreich abgerufen
		this.log.debug(`[controller] Data retrieved: ${JSON.stringify(result)}`);

		try {
			// Verarbeitung der Daten hier ...
			await this.setState('info.lastUpdate', { val: Date.now(), ack: true });
		} catch (err: unknown) {
			this.log.error(`[controller] Data processing failed: ${String(err)}`);

			//this.stopAdapter();
			// 3. Nächsten regulären Abruf einplanen
			this.timeoutId = this.setTimeout(() => {
				this.timeoutId = undefined;
				void this.controller();
			}, 60 * 60_000);
			return;
		}

		this.retryCount = 0;
		this.log.info('[controller] Data retrieved successfully.');

		// 3a. Scheduled-Lauf erfolgreich abgeschlossen
		//this.stopAdapter();
		// 3. Nächsten regulären Abruf einplanen
		this.timeoutId = this.setTimeout(() => {
			this.timeoutId = undefined;
			void this.controller();
		}, 60 * 60_000);
	}

	/**
	 * worker function to call data from the selected stations
	 */
	async worker(): Promise<boolean> {
		const selectedStations = this.config.stations;
		this.log.info(`[worker] Attempting to call data from the selected stations: ${selectedStations}`);
		await this.initializeStations(); // create channels for each station
		//
		let success = false;

		try {
			for (const station of selectedStations) {
				await this.delay(Math.floor(Math.random() * 1000));
				this.log.debug(`[worker] fetches data from ${station}`);
				this.numberOfElements = 0;

				// all available components
				const measurement = await getMeasurements(station);
				console.log(`[worker] Measurement data for station ${station}: ${JSON.stringify(measurement)}`);
				if (measurement.success) {
					await this.parseData(measurement);
					success = measurement.success;
				}

				// only specified component
				const measurementComp = await getMeasurementsComp(station, 2); // 2 = CO
				if (measurementComp.success) {
					await this.parseData(measurementComp);
				}

				// 24h available components
				const measurement24h = await getMeasurements24h(station);
				if (measurement24h.success && measurement24h.history) {
					await this.persistHistory24h(station, measurement24h.history);
				}
			}
			// 4. Daten erfolgreich abgerufen
			return success;
		} catch (error: unknown) {
			if (error instanceof Error) {
				this.log.error(`[worker] Error: ${error.message}`);
			} else {
				this.log.error(`[worker] Unknown error: ${JSON.stringify(error)}`);
			}
			return false;
		}
	}

	/**
	 * Persists the 24h history for a station
	 
	 * @param station Station Code
	 * @param history 24h history data
	 */
	private async persistHistory24h(station: string, history: AirQualityHistory): Promise<void> {
		const id = `${station}.History24h`;

		await this.setObjectNotExistsAsync(id, {
			type: 'state',
			common: {
				name: {
					en: '24h History',
					de: '24h Historie',
					ru: '24-часовая история',
					pt: 'História 24h',
					nl: '24 uur per dag geschiedenis',
					fr: '24h History',
					it: 'Storia 24 ore',
					es: '24h History',
					pl: 'Historia 24h',
					uk: '24-годинна історія',
					'zh-cn': '24 小时历史',
				},
				type: 'string',
				role: 'json',
				read: true,
				write: false,
			},
			native: {},
		});

		await this.setState(id, JSON.stringify(history), true);
		this.log.debug(`[persistHistory24h] History gespeichert: ${id}`);
	}

	/**
	 * Persist the measurements
	 *
	 * @param station Station Code
	 * @param sensor Sensor
	 * @param name Description
	 * @param value Value
	 * @param unit Unit
	 * @param role Role
	 */
	async persistData(
		station: string,
		sensor: string,
		name: string,
		value: number | string,
		unit: string,
		role: string,
	): Promise<void> {
		const dp_Sensor = `${this.removeInvalidCharacters(station)}.${this.removeInvalidCharacters(sensor)}`;
		this.log.silly(
			`[persistData] Station "${station}"  Sensor "${sensor}"  Desc "${name}" with value: "${value}" and unit "${unit}" as role "${role}"`,
		);
		//
		if (isNumber(value)) {
			//value = parseFloat(value);
			await this.setObjectNotExistsAsync(dp_Sensor, {
				type: 'state',
				common: {
					name: name,
					type: 'number',
					role: role,
					unit: unit,
					read: true,
					write: false,
				},
				native: {},
			});
		} else {
			// or <string>
			await this.setObjectNotExistsAsync(dp_Sensor, {
				type: 'state',
				common: {
					name: name,
					type: 'string',
					role: role,
					unit: unit,
					read: true,
					write: false,
				},
				native: {},
			});
		}
		//
		await this.setState(dp_Sensor, { val: value, ack: true, q: 0x00 });
		//
		function isNumber(n: any): boolean {
			return !isNaN(parseFloat(n)) && !isNaN(n - 0);
		}
	}

	/**
	 *	Store metadata for the station
	 *
	 * @param station Station Code
	 * @param valueNMT Number of measurement types
	 * @param valueTLM Time of the last measurement
	 */
	async storeData(station: string, valueNMT: number | string, valueTLM: number | string): Promise<void> {
		const dp_Station = this.removeInvalidCharacters(station);
		// Store Number of measurement types
		const dp_SensorNMT = `${dp_Station}._NMT`;
		this.log.silly(`[storeData] Station "${station}", Sensor "_NMT" with value: "${valueNMT}"`);
		//
		await this.setObjectNotExistsAsync(dp_SensorNMT, {
			type: 'state',
			common: {
				name: {
					en: 'Number of measurement types',
					de: 'Anzahl der Messarten',
					ru: 'Число типов измерений',
					pt: 'Número de tipos de medição',
					nl: 'Aantal meettypes',
					fr: 'Nombre de types de mesure',
					it: 'Numero di tipi di misura',
					es: 'Número de tipos de medición',
					pl: 'Liczba typów pomiarów',
					uk: 'Кількість типів вимірювання',
					'zh-cn': '计量类型数目',
				},
				type: 'number',
				role: 'value.max',
				unit: '',
				read: true,
				write: false,
			},
			native: {},
		});
		//
		await this.setState(dp_SensorNMT, { val: valueNMT, ack: true, q: 0x00 });
		//
		// Store Time of the last measurement
		const dp_SensorTLM = `${dp_Station}._TLM`;
		this.log.silly(`[storeData] Station "${station}", Sensor "_TLM" with value: "${valueTLM}"`);
		//
		await this.setObjectNotExistsAsync(dp_SensorTLM, {
			type: 'state',
			common: {
				name: {
					en: 'Time of the last measurement',
					de: 'Zeitpunkt der letzten Messung',
					ru: 'Время последнего измерения',
					pt: 'Tempo da última medição',
					nl: 'Tijd van de laatste meting',
					fr: 'Durée de la dernière mesure',
					it: "Tempo dell' ultima misura",
					es: 'Tiempo de la última medición',
					pl: 'Czas ostatniego pomiaru',
					uk: 'Час останнього вимірювання',
					'zh-cn': '上次测量的时间',
				},
				type: 'string',
				role: 'value.string',
				unit: '',
				read: true,
				write: false,
			},
			native: {},
		});
		//
		await this.setState(dp_SensorTLM, { val: valueTLM, ack: true, q: 0x00 });
	}

	/**
	 * Retrieves the desired data from the payload and prepares data for storage
	 *
	 * @param {} payload Object from Response
	 * @returns void
	 */
	async parseData(payload: any): Promise<void> {
		this.log.debug(`[parseData] Payload: ${JSON.stringify(payload)}`);
		/*
		Payload: {"stationId":"145","measurementTime":"2025-06-03 14:00:00","measurementValues":[
		[3,105,1,"1.746"],[5,5,0,"0.25"],[1,17,0,"0.85"],[9,10,0,"1"]
		]}
		*/
		if (Object.keys(payload).length === 0) {
			this.log.debug('[parseData] No data received');
			return;
		}
		//
		const stationId: number = payload.stationId;
		const timeEndAdjusted = formatUbaMeasurementTime(payload.measurementTime);
		//console.log(`[parseData] Adjusted measurement time: ${timeEndAdjusted}`);

		for (const item of Object.keys(payload.measurementValues)) {
			const measurement = payload.measurementValues[item];
			await this.persistData(
				this.stationList[stationId].code,
				this.components[measurement[0]].code,
				this.components[measurement[0]].desc,
				measurement[1], // Value
				this.components[measurement[0]].unit,
				'value',
			);
			this.numberOfElements++;
		}
		if (this.numberOfElements > 0) {
			await this.storeData(this.stationList[stationId].code, this.numberOfElements, timeEndAdjusted);
		}
		this.log.debug(`[parseData] Measured values from ${this.numberOfElements} sensors determined`);
		return;
	}

	private async initializeStations(): Promise<void> {
		for (const stationId of this.config.stations) {
			const station = Object.values(this.stationList).find(entry => entry.code === stationId);

			if (!station) {
				this.log.warn(`[initializeStations] Station ${stationId} nicht in der UBA-Stationsliste gefunden.`);
				continue;
			}

			await this.createObject(station.code, station.city, station.street);
		}
	}

	/**
	 * Create a channel for station
	 *
	 * @param station Station Code
	 * @param description Station City
	 * @param location Station Street
	 */
	async createObject(station: string, description: string, location: string): Promise<void> {
		const dp_Channel = this.removeInvalidCharacters(station);
		//
		if (await this.objectExists(dp_Channel)) {
			return;
		}
		//
		await this.setObjectNotExists(dp_Channel, {
			type: 'channel',
			common: {
				name: {
					en: 'Measurements from station',
					de: 'Messungen von Station',
					ru: 'Измерение со станции',
					pt: 'Medidas da estação',
					nl: 'Metingen vanaf het station',
					fr: 'Mesures de la station',
					it: 'Misure dalla stazione',
					es: 'Mediciones de la estación',
					pl: 'Pomiary ze stacji',
					uk: 'Вимірювання зі станції',
					'zh-cn': '来自该站点的测量数据',
				},
				desc: `${description}> ${location}`,
				role: 'info',
			},
			native: {},
		});
		this.log.debug(`[createObject] Station "${station}" City "${description}"`);
	}

	/**
	 * Use the specified coordinates from the configuration
	 *
	 * @returns Koordinates(lat, lon)
	 */
	getLocation(): Home {
		if (this.latitude == undefined || this.latitude == 0 || this.longitude == undefined || this.longitude == 0) {
			this.log.warn(
				'longitude/latitude not set in system-config - please check instance configuration of "System settings"',
			);
			return { lat: -1, lon: -1 };
		}
		this.log.debug(`[getLocation] using Latitude: ${this.latitude} and Longitude: ${this.longitude}`);
		return { lat: this.latitude, lon: this.longitude };
	}

	/**
	 * search for the nearest station using coordinates
	 *
	 * @param localHome Koordinates from system
	 * @param coordinates Koordinates from stations
	 * @returns stationId
	 */
	findNearestStation(localHome: Home, coordinates: Stations): number {
		let minDistance: number = Number.MAX_VALUE;
		let nearestStation = 0;
		this.log.debug(`[findNearestStation]: Latitude: ${localHome.lat} Longitude: ${localHome.lon}`);
		//
		for (const key of Object.keys(coordinates)) {
			const distance = this.getDistanceFromLatLonInKm(
				localHome.lat,
				localHome.lon,
				parseFloat(coordinates[key].lat),
				parseFloat(coordinates[key].lon),
			);
			if (distance < minDistance) {
				minDistance = distance;
				nearestStation = parseInt(key);
			}
		}
		this.log.debug(`[findNearestStation]: >>> Station Idx: ${nearestStation}`);
		return nearestStation;
	}

	/**
	 * write code of Station in UI-config
	 *
	 * @param localStation code of mesurement station
	 */
	async writeStationToConfig(localStation: string): Promise<void> {
		const _station: Array<string> = [];
		await this.getForeignObject(`system.adapter.${this.namespace}`, (err, obj) => {
			if (err) {
				this.log.error(`[writeStationToConfig] ${err}`);
			} else {
				if (obj) {
					_station.push(localStation); // must be an array
					obj.native.stations = _station; // modify object
					this.setForeignObject(obj._id, obj, err => {
						if (err) {
							this.log.error(`[writeStationToConfig] Error when writing in config: ${err}`);
						} else {
							this.log.debug(`[writeStationToConfig] New Station in config: ${localStation}`);
						}
					});
				}
			}
		});
	}

	/**
	 * calculates the distance between two coordinates using the Haversine formula
	 *
	 * @param lat1 Latitude of the place of residence
	 * @param lon1 Longitude of the place of residence
	 * @param lat2 Latitude of the station
	 * @param lon2 Longitude of the station
	 * @returns Distance to the station
	 */
	getDistanceFromLatLonInKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
		const R = 6371; // Radius of the earth in kilometres
		const dLat = deg2rad(lat2 - lat1);
		const dLon = deg2rad(lon2 - lon1);
		const a =
			Math.sin(dLat / 2) * Math.sin(dLat / 2) +
			Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
		const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
		const d = R * c; // Distance in km
		return d;
		// Convert to radians
		function deg2rad(deg: number): number {
			return deg * (Math.PI / 180);
		}
	}

	/**
	 * removes illegal characters
	 *
	 * @param inputString Designated name for an object/data point
	 * @returns Cleaned name for an object/data point
	 */
	removeInvalidCharacters(inputString: string): string {
		const regexPattern = '[^a-zA-Z0-9]+';
		const regex = new RegExp(regexPattern, 'gu');
		return inputString.replace(regex, '_');
	}

	/**
	 * my own methode to stop an adapter
	 */
	private stopAdapter(): void {
		this.log.debug('[stopAdapter] The adapter is stopped as scheduled');

		if (this.timeoutId !== undefined) {
			this.clearTimeout(this.timeoutId);
			this.timeoutId = undefined;
		}

		this.terminate(utils.EXIT_CODES.ADAPTER_REQUESTED_TERMINATION);
	}

	/**
	 * Is called when adapter shuts down - callback has to be called under any circumstances!
	 *
	 * @param callback Callback
	 */
	private onUnload(callback: () => void): void {
		try {
			// Here you must clear all timeouts or intervals that may still be active
			//clear setTimeout
			if (this.timeoutId != undefined) {
				this.log.debug(`[onUnload] Clear timeout with id: ${this.timeoutId}`);
				this.clearTimeout(this.timeoutId); // Cancels the timeout
				this.timeoutId = undefined;
			}
			callback();
		} catch (e) {
			this.log.debug(`[onUnload] ${JSON.stringify(e)}`);
			callback();
		}
	}
}

if (require.main !== module) {
	// Export the constructor in compact mode
	module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Airquality(options);
} else {
	// otherwise start the instance directly
	(() => new Airquality())();
}
