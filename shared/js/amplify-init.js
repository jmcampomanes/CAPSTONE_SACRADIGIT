// amplify-init.js — place at project root, next to amplify_outputs.json
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import outputs from '../../amplify_outputs.json';
import { installActivityLog } from './activity-log.js';
import { installRecycleBin } from './recycle-bin.js';

Amplify.configure(outputs);
export const client = generateClient();
// Staff deletes are saved to the Recycle Bin first (installed before the log so the log wraps it)
installRecycleBin(client);
// Every staff change, from any portal, goes to Activity Logs (see activity-log.js)
installActivityLog(client);
