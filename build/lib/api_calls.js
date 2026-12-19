'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
exports.getStations = getStations;
exports.v2_getComponents = v2_getComponents;
exports.getComponents = getComponents;
exports.getMeasurements = getMeasurements;
exports.getMeasurements24h = getMeasurements24h;
exports.getMeasurementsComp = getMeasurementsComp;
exports.formatUbaMeasurementTime = formatUbaMeasurementTime;
const fs_1 = require("fs");
const baseUrl = 'https://luftdaten.umweltbundesamt.de/api/air-data/v4/';
//					https://luftdaten.umweltbundesamt.de/api/air-data/v4/doc
/**
 *
 * @returns Stations with airquality
 */
async function getStations() {
    const stations = {};
    try {
        const url = `${baseUrl}stations/json?use=measure&lang=de`; // Stations that also provide measured values
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
            },
        });
        if (!response.ok) {
            throw new Error(`[getStations] HTTP-Fehler: ${response.status}`);
        }
        const raw = (await response.json());
        console.log('[getStations] Count:', raw.count);
        //raw.count = 0; // Setze count auf 0, um leere Antwort zu simulieren
        // Überprüfe, ob die Antwortstruktur gültig ist
        if (!raw || typeof raw !== 'object' || !raw.data || typeof raw.data !== 'object' || raw.count < 1) {
            throw new Error('[getStations] Invalid or empty response structure from the server');
        }
        // Iteriere über die Stationseinträge
        for (const key in raw.data) {
            const entry = raw.data[key];
            if (!isValidStationEntry(entry)) {
                console.warn(`[getStations] Invalid entry for key "${key}":`, entry);
                continue;
            }
            const id = entry[0];
            stations[id] = {
                id,
                code: entry[1],
                city: entry[3],
                lon: entry[7],
                lat: entry[8],
                network: entry[12],
                street: entry[17],
                number: entry[18],
                zipcode: entry[19],
            };
        }
        // Wenn keine gültigen Stationen gefunden wurden → Fehler!
        if (Object.keys(stations).length === 0) {
            throw new Error('No valid stations found');
        }
        return stations;
    }
    catch (error) {
        console.error('Error when calling up station data: ', error);
        throw error;
    }
    // only these fields of the stations are of interest
    function isValidStationEntry(entry) {
        if (!Array.isArray(entry) || entry.length < 20) {
            return false;
        }
        const expectedStrings = [0, 1, 3, 7, 8, 12, 17, 18, 19];
        return expectedStrings.every(index => typeof entry[index] === 'string');
    }
}
/**
 *
 * @returns Components
 */
async function v2_getComponents() {
    const url = `${baseUrl}components/json?lang=de`;
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
            },
        });
        if (!response.ok) {
            throw new Error(`[getComponents] HTTP Error: ${response.status}`);
        }
        const raw = (await response.json());
        if (!raw || typeof raw !== 'object') {
            throw new Error('[getComponents] Unexpected response format');
        }
        const components = {};
        for (const key of Object.keys(raw)) {
            // skip Metadata like "count" and "indices"
            if (key === 'count' || key === 'indices') {
                continue;
            }
            const entry = raw[key];
            //console.log('[getComponents] Entry ', entry);
            if (Array.isArray(entry) && entry.length >= 5) {
                const [id, code, symbol, unit, desc] = entry;
                components[id] = {
                    id,
                    code,
                    symbol,
                    unit,
                    desc,
                };
            }
            else {
                console.warn(`[getComponents] Invalid entry for key "${key}":`, entry);
            }
        }
        if (Object.keys(components).length === 0) {
            throw new Error('No valid components found');
        }
        return components;
    }
    catch (error) {
        console.error('Error when calling up the components:', error);
        throw error;
    }
}
/**
 *
 * @returns Components
 */
async function getComponents() {
    const url = `${baseUrl}components/json?lang=de`;
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
            },
        });
        if (!response.ok) {
            throw new Error(`[getComponents] HTTP Error: ${response.status}`);
        }
        const raw = (await response.json());
        if (!raw || typeof raw !== 'object') {
            throw new Error('[getComponents] Unexpected response format');
        }
        const components = {};
        for (const key of Object.keys(raw)) {
            // skip Metadata like "count" and "indices"
            if (key === 'count' || key === 'indices' || key === 'meta') {
                continue;
            }
            const entry = raw[key];
            //console.log('[getComponents] Entry ', entry);
            if (Array.isArray(entry) && entry.length >= 5) {
                const [id, code, symbol, unit, desc] = entry;
                components[id] = {
                    id,
                    code,
                    symbol,
                    unit,
                    desc,
                };
            }
            else {
                console.warn(`[getComponents] Invalid entry for key "${key}":`, entry);
            }
        }
        if (Object.keys(components).length === 0) {
            throw new Error('No valid components found');
        }
        return components;
    }
    catch (error) {
        console.error('Error when calling up the components:', error);
        throw error;
    }
}
/**
 * getMeasurements
 * @param stationCode alphanumeric Code
 * @returns Measurements
 */
async function getMeasurements(stationCode) {
    try {
        const urlSpec = 'airquality/json?';
        const urlStation = await prepareQueryParameters(stationCode);
        const url = [baseUrl, urlSpec, urlStation].join('');
        //const url ="https://luftdaten.umweltbundesamt.de/api/air-data/v4/airquality/json?date_from=2026-10-20&time_from=1&date_to=2026-10-20&time_to=1&station=DENW431";
        //console.log('[getMeasurements] URL ', url);
        await writeLog({ path: '/home/raschy/logs', file: 'airquality.log' }, `[getMeasurements] URL:  ${url}`);
        //
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
            },
        });
        if (!response.ok) {
            throw new Error(`[getMeasurements] HTTP-Fehler: ${response.status}`);
        }
        //
        const measuresResponse = (await response.json());
        await writeLog({ path: '/home/raschy/logs', file: 'airquality.log' }, `[getMeasurements] measuresResponse:  ${JSON.stringify(measuresResponse)}`);
        //
        if (!measuresResponse ||
            typeof measuresResponse !== 'object' ||
            !measuresResponse.data ||
            typeof measuresResponse.data !== 'object') {
            throw new Error('Invalid or empty response');
        }
        //
        //console.log('[#getMeasurements] Request:', measuresResponse.request);
        //console.log('[#getMeasurements] Indices:', measuresResponse.indices);
        //console.log('[#getMeasurements] Count:', measuresResponse.count);
        //console.log('[#getMeasurements##] data:', measuresResponse.data);
        //
        // Iteriere über die Messwerte
        for (const stationId of Object.keys(measuresResponse.data)) {
            const airQualityData = measuresResponse.data[stationId];
            //console.log('[#getMeasurements] airQualityData: ', airQualityData);
            //console.log(`[#getMeasurements] Verarbeite Station: ${stationId}`);
            if (typeof airQualityData !== 'object' || !airQualityData) {
                continue;
            }
            // Wenn keine Daten empfangen wurden, leeres Objekt
            if (measuresResponse.count < 1) {
                //console.log('[#getMeasurements] NoData, empty');
                return { success: false };
            }
            //
            for (const datetime of Object.keys(airQualityData)) {
                const entry = airQualityData[datetime];
                //console.log('[#getMeasurements] Entry ', JSON.stringify(entry));
                //console.log(`[#getMeasurements] Verarbeite Messwert für ${stationId} @ ${datetime}`);
                if (!Array.isArray(entry) || entry.length < 4) {
                    console.warn(`[getMeasurements] Invalid entry for ${stationId} @ ${datetime}`);
                    continue;
                }
                const [endTime, , , ...componentArrays] = entry;
                //console.log('[#getMeasurements] EndTime ', endTime); //Date of measure end  in CET - string
                //console.log('[#getMeasurements] Array ', componentArrays);
                const result = {
                    success: true,
                    stationId,
                    measurementTime: endTime,
                    measurementValues: componentArrays,
                };
                return result;
            }
        }
        return { success: false };
    }
    catch (error) {
        console.error('Error when calling up the measured values:', error);
        throw error;
    }
}
/**
 * getMeasurements24h
 * @param stationCode
 * @returns
 */
async function getMeasurements24h(stationCode) {
    try {
        const urlSpec = 'airquality/json?';
        const urlStation = await prepareQueryParameters24h(stationCode);
        const url = [baseUrl, urlSpec, urlStation].join('');
        //console.log('[getMeasurements24h] URL ', url);
        await writeLog({ path: '/home/raschy/logs', file: 'airquality24h.log' }, `[getMeasurements24h] URL:  ${url}`);
        //
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
            },
        });
        if (!response.ok) {
            throw new Error(`[getMeasurements24h] HTTP-Fehler: ${response.status}`);
        }
        //
        const measuresResponse = (await response.json());
        await writeLog({ path: '/home/raschy/logs', file: 'airquality24h.log' }, `[getMeasurements24h] measuresResponse:  ${JSON.stringify(measuresResponse)}`);
        //
        const history = parseMeasurements24h(measuresResponse);
        //console.log('[getMeasurements24h] History:', JSON.stringify(history, null, 2),);
        return { success: true, stationId: Object.keys(measuresResponse.data)[0], history };
    }
    catch (error) {
        console.error('Error when calling up the measured values:', error);
        throw error;
    }
}
/**
 * parseMeasurements24h
 * @param response
 * @returns
 */
function parseMeasurements24h(response) {
    const result = {};
    //console.log('[parseMeasurements24h] Response:', JSON.stringify(response, null, 2));
    for (const stationId of Object.keys(response.data)) {
        const measurements = response.data[stationId];
        //console.log('[parseMeasurements24h] Measurements for station:', stationId, measurements);
        // Alle vorhandenen Komponenten ermitteln
        const componentIds = new Set();
        for (const measurement of Object.values(measurements)) {
            for (let i = 3; i < measurement.length; i++) {
                const component = measurement[i];
                componentIds.add(component[0]);
            }
        }
        //console.log('[parseMeasurements24h] Found component IDs:', Array.from(componentIds));
        // Für jede Stunde und jede Komponente einen Eintrag erzeugen
        for (const componentId of componentIds) {
            result[componentId] = [];
        }
        for (const [measureStart, measurement] of Object.entries(measurements)) {
            const measureEnd = measurement[0];
            //console.log(`[parseMeasurements24h] Measure start: ${measureStart}, Measure end: ${measureEnd}, Measurement:`, measurement);
            for (const componentId of componentIds) {
                let componentValue = null;
                for (let i = 3; i < measurement.length; i++) {
                    const component = measurement[i];
                    if (component[0] === componentId) {
                        componentValue = component[1];
                        break;
                    }
                }
                result[componentId].push({ time: measureEnd, value: componentValue });
            }
        }
    }
    return result;
}
/**
 *
 * @param stationCode alphanumeric Code
 * @param component number
 * @returns Measurements
 */
async function getMeasurementsComp(stationCode, component) {
    try {
        const urlSpec = 'measures/json?';
        const urlStation = await prepareQueryParameters(stationCode);
        const url = [baseUrl, urlSpec, urlStation, '&component=', component, '&scope=4'].join('');
        // scope=2 ==>  "Ein-Stunden-Mittelwert"; scope=4 ==> "Acht-Stunden-Mittelwert"
        //	CO (component=2) only works with scope 4!
        //
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
            },
        });
        if (!response.ok) {
            throw new Error(`[getMeasurementsComp] HTTP-Fehler: ${response.status}`);
        }
        const measuresResponse = (await response.json());
        if (!measuresResponse ||
            typeof measuresResponse !== 'object' ||
            !measuresResponse.data ||
            typeof measuresResponse.data !== 'object') {
            throw new Error('Invalid or empty response');
        }
        // Iteriere über die Messwerte
        for (const stationId of Object.keys(measuresResponse.data)) {
            const airQualityData = measuresResponse.data[stationId];
            if (typeof airQualityData !== 'object' || !airQualityData) {
                continue;
            }
            // Wenn keine Daten empfangen wurden, leeres Objekt
            for (const datetime of Object.keys(airQualityData)) {
                const entry = airQualityData[datetime];
                if (!Array.isArray(entry) || entry.length < 4) {
                    console.warn(`[#getMeasurementsComp] Invalid entry for ${stationId} @ ${datetime}`);
                    continue;
                }
                /*
                [	"0: Id of component - integer",
                          "1: Id of scope - integer",
                          "2: Value - number",
                          "3: Date of measure end - string",
                        "4: Index - string|null"	]
                    */
                const [componentId, scopeId, value, endTime, index] = entry;
                const componentArray = [Number(componentId), value, scopeId, String(index)];
                const result = {
                    success: true,
                    stationId,
                    measurementTime: String(endTime),
                    measurementValues: [componentArray],
                };
                return result;
            }
        }
        return { success: false };
    }
    catch (error) {
        console.error('Error when calling up the measured values: ', error);
        throw error;
    }
}
/**
 * Formats the UBA measurement time string into a more readable format.
 *
 * @param value The raw measurement time string.
 * @returns The formatted time string.
 */
function formatUbaMeasurementTime(value) {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
    if (!match) {
        throw new Error(`Invalid UBA measurement time: ${value}`);
    }
    const summerOffset = new Date().getTimezoneOffset() / 60;
    //console.log(`[formatUbaMeasurementTime] Current timezone offset in hours: ${summerOffset}`);
    const [, y, mo, d, h, mi, s] = match;
    // UBA JSON uses fixed MEZ (UTC+1), also during summer.
    const timestamp = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h) + summerOffset, // Adjust for UTC+1 (MEZ) and UTC+2 (MESZ)
    Number(mi), Number(s));
    const parts = new Intl.DateTimeFormat('de-DE', {
        timeZone: 'Europe/Berlin',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(new Date(timestamp));
    const get = (type) => parts.find(part => part.type === type)?.value ?? '';
    return `${get('day')}.${get('month')}.${get('year')} ${get('hour')}:${get('minute')}`;
}
/**
 * prepareQueryParameters
 * @param stationCode alphanumeric Code
 * @returns preparedQuery
 */
function prepareQueryParameters(stationCode) {
    const queryTime = new Date();
    // Datum und Stunde des Abfragezeitpunkts
    const year = queryTime.getUTCFullYear();
    const month = String(queryTime.getUTCMonth() + 1).padStart(2, '0');
    const day = String(queryTime.getUTCDate()).padStart(2, '0');
    const hour = queryTime.getUTCHours();
    // Debug-Ausgabe
    //console.log(`[prepareQueryParameters] Query time: ${queryTime.toLocaleString('de-DE')}, Year: ${year}, Month: ${month}, Day: ${day}, Hour: ${hour}`);
    // UBA-Stunde und gegebenenfalls UBA-Datum bestimmen
    const ubaDate = new Date(queryTime);
    const timeFrom = hour === 0 ? 24 : hour;
    if (hour === 0) {
        ubaDate.setDate(ubaDate.getDate() - 1);
    }
    // UBA-Datum formatieren
    const ubaYear = ubaDate.getUTCFullYear();
    const ubaMonth = String(ubaDate.getUTCMonth() + 1).padStart(2, '0');
    const ubaDay = String(ubaDate.getUTCDate()).padStart(2, '0');
    const ubaDateStr = `${ubaYear}-${ubaMonth}-${ubaDay}`;
    /*
    // Debug-Ausgabe
    console.log(
        `[# prepareQueryParameters] UBA date: ${ubaDate.toLocaleString('de-DE')}, ` +
        `Year: ${ubaYear}, Month: ${ubaMonth}, Day: ${ubaDay}, Hour: ${timeFrom} ==> UBA date string: ${ubaDateStr}`,
    );
    */
    // Parameter zusammenstellen
    const parameters = [
        `date_from=${ubaDateStr}`,
        `time_from=${timeFrom}`,
        `date_to=${ubaDateStr}`,
        `time_to=${timeFrom}`,
    ];
    if (stationCode.trim() !== '') {
        parameters.push(`station=${encodeURIComponent(stationCode)}`);
    }
    writeLog({ path: '/home/raschy/logs', file: 'airquality.log' }, `[prepareQueryParameters] Start: ${queryTime.toLocaleString()}, UBA-Datum: ${ubaDateStr}, UBA-Stunde: ${timeFrom}`);
    return parameters.join('&');
}
/**
 * prepareQueryParameters24h
 * @param stationCode
 * @returns
 */
async function prepareQueryParameters24h(stationCode) {
    const endTime = new Date();
    endTime.setMinutes(0, 0, 0);
    // Letzte abgeschlossene Stunde
    endTime.setHours(endTime.getHours() - 1);
    const startTime = new Date(endTime);
    startTime.setHours(startTime.getHours() - 23);
    const formatDate = (date) => [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
    ].join('-');
    const formatHour = (date) => date.getHours() === 0 ? 24 : date.getHours();
    const parameters = [
        `date_from=${formatDate(startTime)}`,
        `time_from=${formatHour(startTime)}`,
        `date_to=${formatDate(endTime)}`,
        `time_to=${formatHour(endTime)}`,
        `station=${encodeURIComponent(stationCode)}`,
    ].join('&');
    writeLog({ path: '/home/raschy/logs', file: 'airquality24h.log' }, `[prepareQueryParameters] Start: ${startTime.toLocaleString()}, Parameters: ${parameters}`);
    return parameters;
}
/**
 *
 * @param stationCode alphanumeric Code
 * @returns preparedQuery
 */
function v1_prepareQueryParameters(stationCode) {
    // Eine Stunde zurückrechnen
    const queryTime = new Date(Date.now() - 60 * 60 * 1000);
    //const queryTime = new Date(new Date(2026, 11, 7, 10, 5).getTime() - 60 * 60 * 1000); // Testdatum: 6. Dezember 2026, 00:05 Uhr
    // Datum und Stunde des Abfragezeitpunkts
    const year = queryTime.getFullYear();
    const month = String(queryTime.getMonth() + 1).padStart(2, '0');
    const day = String(queryTime.getDate()).padStart(2, '0');
    const hour = queryTime.getHours();
    // Debug-Ausgabe
    console.log(`[# prepareQueryParameters] Query time: ${queryTime.toLocaleString('de-DE')}, ` +
        `Year: ${year}, Month: ${month}, Day: ${day}, Hour: ${hour}`);
    // UBA-Stunde und gegebenenfalls UBA-Datum bestimmen
    const ubaDate = new Date(queryTime);
    const timeFrom = hour === 0 ? 24 : hour;
    if (hour === 0) {
        ubaDate.setDate(ubaDate.getDate() - 1);
    }
    // UBA-Datum formatieren
    const ubaYear = ubaDate.getFullYear();
    const ubaMonth = String(ubaDate.getMonth() + 1).padStart(2, '0');
    const ubaDay = String(ubaDate.getDate()).padStart(2, '0');
    const ubaDateStr = `${ubaYear}-${ubaMonth}-${ubaDay}`;
    // Debug-Ausgabe
    console.log(`[# prepareQueryParameters] UBA date: ${ubaDate.toLocaleString('de-DE')}, ` +
        `Year: ${ubaYear}, Month: ${ubaMonth}, Day: ${ubaDay}, Hour: ${timeFrom} ==> UBA date string: ${ubaDateStr}`);
    // Parameter zusammenstellen
    const parameters = [
        `date_from=${ubaDateStr}`,
        `time_from=${timeFrom}`,
        `date_to=${ubaDateStr}`,
        `time_to=${timeFrom}`,
    ];
    if (stationCode.trim() !== '') {
        parameters.push(`station=${encodeURIComponent(stationCode)}`);
    }
    //console.log(        `[# prepareQueryParameters] UBA date: ${ubaDateStr}, UBA hour: ${timeFrom}`,    );
    writeLog({ path: '/home/raschy/logs', file: 'airquality.log' }, `[prepareQueryParameters] Start: ${queryTime.toLocaleString()}, UBA-Datum: ${ubaDateStr}, UBA-Stunde: ${timeFrom}`);
    return parameters.join('&');
}
/**
 * Writes a log entry to a file.
 *
 * @param fileObj The file object containing the path and filename.
 * @param logEntry The log entry to write.
 */
function writeLog(fileObj, logEntry) {
    // Get the current date and time
    const now = new Date();
    const dateTime = now.toLocaleString('fr-CH'); // best format for log-entrys
    // Format the log entry
    const data = `${dateTime}\t${logEntry}\n`;
    return appendDataToFile(fileObj, data);
}
/**
 *
 * @param fileObj The file object containing the path and filename.
 * @description Appends data to a file, creating the directory if it does not exist.
 * @returns A promise that resolves when the data has been appended.
 * @param data The data to append to the file.
 */
async function appendDataToFile(fileObj, data) {
    //console.log(`(f) checkDirectory ${JSON.stringify(fileObj)}`);
    if (!fileObj.path.endsWith('/')) {
        fileObj.path += '/';
        //console.log(`"/" wurde an ${fileObj.path} angefügt.`);
    }
    //
    try {
        // Überprüfen und Verzeichnis erstellen, falls es nicht existiert
        await fs_1.promises.mkdir(fileObj.path, { recursive: true });
        // Daten an die Datei anhängen
        const filename = fileObj.path + dynFilename(fileObj); //fileObj.file;
        //console.log(`Filename: ${filename}`);
        await fs_1.promises.appendFile(filename, data);
        //console.log(`Daten wurden erfolgreich an die Datei ${filename} angehängt.`);
    }
    catch (error) {
        if (error.code === 'EACCES') {
            console.log('Zugriffsfehler: Sie haben keine Berechtigung zum Anhängen von Daten an die Datei.');
        }
        else if (error.code === 'ENOENT') {
            console.log(`Datei oder Verzeichnis nicht gefunden: ${error.path}`);
        }
        else if (error.code === 'ENOTDIR') {
            console.log(`Pfad ist kein Verzeichnis: ${error.path}`);
        }
        else {
            console.log('Ein unbekannter Fehler ist aufgetreten:');
        }
    }
    //console.log('Fertig');
    //__________________________
    // Dynamic filename for logfiles
    function dynFilename(fileObj) {
        const f = fileObj.file.split('.');
        const dynFile = [f[0], '_', logDate4File(), '.', f[1]].join('');
        return dynFile;
    }
    //
    //__________________________
    // Format date for logfiles
    function logDate4File() {
        const d = new Date();
        const year = d.getFullYear() - 2000;
        const month = (d.getMonth() + 1).toString().padStart(2, '0');
        const day = d.getDate().toString().padStart(2, '0');
        return `${year}${month}${day}`;
    }
}
//# sourceMappingURL=api_calls.js.map