import { contextBridge, ipcRenderer } from 'electron';
import type { Download, LibraryState, LumenApi, OverlayLook, PerfSample, UpdateState, VoiceState } from '../shared/types';

const api: LumenApi = {
  platform: process.platform,
  getLibrary: () => ipcRenderer.invoke('library:get'),
  scan: () => ipcRenderer.invoke('library:scan'),
  launch: (id) => ipcRenderer.invoke('game:launch', id),
  uninstall: (id) => ipcRenderer.invoke('game:uninstall', id),
  achievements: (id) => ipcRenderer.invoke('game:achievements', id),
  updateGame: (id, patch) => ipcRenderer.invoke('game:update', id, patch),
  addManualGame: (input) => ipcRenderer.invoke('game:addManual', input),
  removeGame: (id) => ipcRenderer.invoke('game:remove', id),
  setCategories: (c) => ipcRenderer.invoke('categories:set', c),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (p) => ipcRenderer.invoke('settings:save', p),
  pickFile: (k) => ipcRenderer.invoke('dialog:pick', k),
  pickFiles: (kind) => ipcRenderer.invoke('dialog:pick', kind, true),
  bundledPadVideos: () => ipcRenderer.invoke('pad:backgrounds'),
  importArt: (f) => ipcRenderer.invoke('art:import', f),
  searchArt: (q) => ipcRenderer.invoke('art:search', q),
  listArt: (id, k) => ipcRenderer.invoke('art:list', id, k),
  freeArt: (q) => ipcRenderer.invoke('art:free', q),
  fixArt: () => ipcRenderer.invoke('art:fix'),
  lookup: (q) => ipcRenderer.invoke('lookup:search', q),
  lookupDetails: (id) => ipcRenderer.invoke('lookup:details', id),
  saveText: (n, c) => ipcRenderer.invoke('file:saveText', n, c),
  openFolder: (p) => ipcRenderer.invoke('shell:openFolder', p),
  power: (a) => ipcRenderer.invoke('power', a),
  gameInfo: (id, refresh) => ipcRenderer.invoke('game:info', id, refresh),
  setGlobalShortcut: (a) => ipcRenderer.invoke('shortcut:global', a),
  accounts: () => ipcRenderer.invoke('accounts:list'),
  launcherIcons: () => ipcRenderer.invoke('launcher:icons'),
  signIn: (id) => ipcRenderer.invoke('accounts:signIn', id),
  signOut: (id) => ipcRenderer.invoke('accounts:signOut', id),
  deals: (r) => ipcRenderer.invoke('store:deals', r),
  pulse: (kind, r) => ipcRenderer.invoke('store:pulse', kind, r),
  onToggleBigScreen: (cb) => {
    const h = () => cb();
    ipcRenderer.on('app:toggleBigScreen', h);
    return () => ipcRenderer.removeListener('app:toggleBigScreen', h);
  },
  setFullscreen: (on) => ipcRenderer.invoke('window:fullscreen', on),
  weather: (f) => ipcRenderer.invoke('weather', f),
  drives: (r) => ipcRenderer.invoke('sys:drives', r),
  temps: (r) => ipcRenderer.invoke('sys:temps', r),
  padBattery: (r) => ipcRenderer.invoke('pad:battery', r),
  downloads: () => ipcRenderer.invoke('downloads:get'),
  clearDownload: (id) => ipcRenderer.invoke('downloads:clear', id),
  openDownloads: (source) => ipcRenderer.invoke('downloads:open', source),
  downloadsLauncher: (source) => ipcRenderer.invoke('downloads:launcher', source),
  bigScreenActive: (on) => ipcRenderer.invoke('app:bigscreen', on),
  onDownloads: (cb) => {
    const h = (_e: unknown, d: Download[]) => cb(d);
    ipcRenderer.on('downloads:changed', h);
    return () => ipcRenderer.removeListener('downloads:changed', h);
  },
  couchStatus: () => ipcRenderer.invoke('couch:status'),
  couchSetup: (on) => ipcRenderer.invoke('couch:setup', on),
  couchOpen: (what) => ipcRenderer.invoke('couch:open', what),
  overlaySync: () => ipcRenderer.invoke('overlay:sync'),
  overlayPeek: (seconds) => ipcRenderer.invoke('overlay:peek', seconds),
  overlayFpsCheck: () => ipcRenderer.invoke('overlay:fpsCheck'),
  onPerfSample: (cb) => {
    const h = (_e: unknown, s: PerfSample) => cb(s);
    ipcRenderer.on('perf:sample', h);
    return () => ipcRenderer.removeListener('perf:sample', h);
  },
  onPerfLook: (cb) => {
    const h = (_e: unknown, l: OverlayLook) => cb(l);
    ipcRenderer.on('perf:look', h);
    return () => ipcRenderer.removeListener('perf:look', h);
  },
  voiceStart: (titles, allowLaunch) => ipcRenderer.invoke('voice:start', titles, allowLaunch),
  voiceStop: () => ipcRenderer.invoke('voice:stop'),
  voiceState: () => ipcRenderer.invoke('voice:state'),
  onVoice: (cb) => {
    const h = (_e: unknown, said: string) => cb(said);
    ipcRenderer.on('voice:heard', h);
    return () => ipcRenderer.removeListener('voice:heard', h);
  },
  onVoiceState: (cb) => {
    const h = (_e: unknown, s: VoiceState) => cb(s);
    ipcRenderer.on('voice:state', h);
    return () => ipcRenderer.removeListener('voice:state', h);
  },
  quit: () => ipcRenderer.invoke('app:quit'),
  updateState: () => ipcRenderer.invoke('update:state'),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb) => {
    const h = (_e: unknown, s: UpdateState) => cb(s);
    ipcRenderer.on('update:changed', h);
    return () => ipcRenderer.removeListener('update:changed', h);
  },
  onLibraryChanged: (cb) => {
    const h = (_e: unknown, s: LibraryState) => cb(s);
    ipcRenderer.on('library:changed', h);
    return () => ipcRenderer.removeListener('library:changed', h);
  }
};

contextBridge.exposeInMainWorld('lumen', api);
