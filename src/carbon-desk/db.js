// The SME's database, kept in this browser (IndexedDB): settings, records, and the original files.
import { get, set, del, createStore } from 'idb-keyval';

const store = createStore('aethera-sme', 'kv');
export const loadState = async () => (await get('state', store)) || null;
export const saveState = s => set('state', s, store);
export const saveFile = (id, blob) => set('file:' + id, blob, store);
export const getFile = id => get('file:' + id, store);
export const deleteFile = id => del('file:' + id, store);
