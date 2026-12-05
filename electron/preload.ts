import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type DesktopBridge } from './ipc';

/**
 * Lo único que la ventana puede pedir al proceso principal. No se expone
 * ipcRenderer ni nada de Node: solo estas dos funciones.
 */
const bridge: DesktopBridge = {
  loadClassroom: () => ipcRenderer.invoke(IPC.load),
  saveClassroom: (state) => ipcRenderer.invoke(IPC.save, state),
};

contextBridge.exposeInMainWorld('chalk', bridge);
