import { ShoppyDB } from '../db/schema';
import { SyncEngine } from './engine';

/** App-wide singletons. The app is a client-only SPA, so creating them at import time is safe. */
export const db = new ShoppyDB();
export const engine = new SyncEngine({ db });
