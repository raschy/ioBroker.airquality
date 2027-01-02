'use strict';
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Created with @iobroker/create-adapter v2.6.5
 */
// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
// Load your modules here, e.g.:
const utils = __importStar(require("@iobroker/adapter-core"));
const web_mgr_1 = require("./web_mgr");
const api_calls_1 = require("./lib/api_calls");
class Airquality extends utils.Adapter {
    constructor(options = {}) {
        super({
            ...options,
            name: 'airquality',
            useFormatDate: true,
        });
        this.on('ready', this.onReady.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }
    stationList = {};
    components = {};
    webManager;
    numberOfElements = 0;
    retryCount = 0;
    retryDelay = 2;
    maxRetries = 5;
    timeoutId;
    /**
     * Is called when databases are connected and adapter received configuration.
     */
    async onReady() {
        this.log.debug('Adapter startet ...');
        this.log.info(`[DEBUG] __dirname=${__dirname}, adapterDir=${this.adapterDir}`);
        // Installation Website
        this.webManager = new web_mgr_1.WebManager(this);
        await this.webManager.start();
        await this.delay(Math.floor(Math.random() * 10000 + 10)); // delay start for 10-20 seconds
        //
        try {
            this.stationList = await (0, api_calls_1.getStations)();
        }
        catch (err) {
            this.log.error(`[onReady] Error when calling getStations: ${JSON.stringify(err)}`);
        }
        try {
            this.components = await (0, api_calls_1.getComponents)();
        }
        catch (err) {
            this.log.error(`[onReady] Error when calling getComponents: ${JSON.stringify(err)}`);
        }
        if (this.config.stations.length == 0) {
            this.log.info('[onReady] No stations specified');
            // if no station is selected in config
            const home = this.getLocation();
            if (home.lat > 0) {
                const nearestStationIdx = this.findNearestStation(home, this.stationList);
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
    async onMessage(obj) {
        //Debugging: Log the received message for debugging purposes
        this.log.info(`[onMessage] Nachricht empfangen: ${JSON.stringify({
            command: obj?.command,
            from: obj?.from,
            callback: !!obj?.callback,
        })}`);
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
    async controller() {
        this.log.debug('[controller] Start controller');
        let result;
        // 1. Daten abrufen
        try {
            result = await this.worker();
            if (!result) {
                throw new Error('No data received.');
            }
        }
        catch (err) {
            this.retryCount++;
            // Bis zu fünf Wiederholungen nach dem ersten Versuch
            if (this.retryCount <= this.maxRetries) {
                this.log.warn(`[controller] Retrieval failed (retry ${this.retryCount}/${this.maxRetries}): ${String(err)}`);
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
        }
        catch (err) {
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
    scheduleNextRun() {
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
    async _controller() {
        this.log.debug('[controller] Start controller');
        let result;
        // 1. Daten abrufen
        try {
            result = await this.worker();
            if (!result) {
                throw new Error('No data received.');
            }
        }
        catch (err) {
            this.retryCount++;
            if (this.retryCount < this.maxRetries) {
                this.log.warn(`[controller] Retrieval failed (attempt ${this.retryCount}/${this.maxRetries}): ${String(err)}`);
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
        }
        catch (err) {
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
    async worker() {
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
                const measurement = await (0, api_calls_1.getMeasurements)(station);
                console.log(`[worker] Measurement data for station ${station}: ${JSON.stringify(measurement)}`);
                if (measurement.success) {
                    await this.parseData(measurement);
                    success = measurement.success;
                }
                // only specified component
                const measurementComp = await (0, api_calls_1.getMeasurementsComp)(station, 2); // 2 = CO
                if (measurementComp.success) {
                    await this.parseData(measurementComp);
                }
                // 24h available components
                const measurement24h = await (0, api_calls_1.getMeasurements24h)(station);
                if (measurement24h.success && measurement24h.history) {
                    await this.persistHistory24h(station, measurement24h.history);
                }
            }
            // 4. Daten erfolgreich abgerufen
            return success;
        }
        catch (error) {
            if (error instanceof Error) {
                this.log.error(`[worker] Error: ${error.message}`);
            }
            else {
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
    async persistHistory24h(station, history) {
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
    async persistData(station, sensor, name, value, unit, role) {
        const dp_Sensor = `${this.removeInvalidCharacters(station)}.${this.removeInvalidCharacters(sensor)}`;
        this.log.silly(`[persistData] Station "${station}"  Sensor "${sensor}"  Desc "${name}" with value: "${value}" and unit "${unit}" as role "${role}"`);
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
        }
        else {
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
        function isNumber(n) {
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
    async storeData(station, valueNMT, valueTLM) {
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
    async parseData(payload) {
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
        const stationId = payload.stationId;
        const timeEndAdjusted = (0, api_calls_1.formatUbaMeasurementTime)(payload.measurementTime);
        //console.log(`[parseData] Adjusted measurement time: ${timeEndAdjusted}`);
        for (const item of Object.keys(payload.measurementValues)) {
            const measurement = payload.measurementValues[item];
            await this.persistData(this.stationList[stationId].code, this.components[measurement[0]].code, this.components[measurement[0]].desc, measurement[1], // Value
            this.components[measurement[0]].unit, 'value');
            this.numberOfElements++;
        }
        if (this.numberOfElements > 0) {
            await this.storeData(this.stationList[stationId].code, this.numberOfElements, timeEndAdjusted);
        }
        this.log.debug(`[parseData] Measured values from ${this.numberOfElements} sensors determined`);
        return;
    }
    async initializeStations() {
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
    async createObject(station, description, location) {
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
    getLocation() {
        if (this.latitude == undefined || this.latitude == 0 || this.longitude == undefined || this.longitude == 0) {
            this.log.warn('longitude/latitude not set in system-config - please check instance configuration of "System settings"');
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
    findNearestStation(localHome, coordinates) {
        let minDistance = Number.MAX_VALUE;
        let nearestStation = 0;
        this.log.debug(`[findNearestStation]: Latitude: ${localHome.lat} Longitude: ${localHome.lon}`);
        //
        for (const key of Object.keys(coordinates)) {
            const distance = this.getDistanceFromLatLonInKm(localHome.lat, localHome.lon, parseFloat(coordinates[key].lat), parseFloat(coordinates[key].lon));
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
    async writeStationToConfig(localStation) {
        const _station = [];
        await this.getForeignObject(`system.adapter.${this.namespace}`, (err, obj) => {
            if (err) {
                this.log.error(`[writeStationToConfig] ${err}`);
            }
            else {
                if (obj) {
                    _station.push(localStation); // must be an array
                    obj.native.stations = _station; // modify object
                    this.setForeignObject(obj._id, obj, err => {
                        if (err) {
                            this.log.error(`[writeStationToConfig] Error when writing in config: ${err}`);
                        }
                        else {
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
    getDistanceFromLatLonInKm(lat1, lon1, lat2, lon2) {
        const R = 6371; // Radius of the earth in kilometres
        const dLat = deg2rad(lat2 - lat1);
        const dLon = deg2rad(lon2 - lon1);
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        const d = R * c; // Distance in km
        return d;
        // Convert to radians
        function deg2rad(deg) {
            return deg * (Math.PI / 180);
        }
    }
    /**
     * removes illegal characters
     *
     * @param inputString Designated name for an object/data point
     * @returns Cleaned name for an object/data point
     */
    removeInvalidCharacters(inputString) {
        const regexPattern = '[^a-zA-Z0-9]+';
        const regex = new RegExp(regexPattern, 'gu');
        return inputString.replace(regex, '_');
    }
    /**
     * my own methode to stop an adapter
     */
    stopAdapter() {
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
    onUnload(callback) {
        try {
            // Here you must clear all timeouts or intervals that may still be active
            //clear setTimeout
            if (this.timeoutId != undefined) {
                this.log.debug(`[onUnload] Clear timeout with id: ${this.timeoutId}`);
                this.clearTimeout(this.timeoutId); // Cancels the timeout
                this.timeoutId = undefined;
            }
            callback();
        }
        catch (e) {
            this.log.debug(`[onUnload] ${JSON.stringify(e)}`);
            callback();
        }
    }
}
if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options) => new Airquality(options);
}
else {
    // otherwise start the instance directly
    (() => new Airquality())();
}
//# sourceMappingURL=main.js.map