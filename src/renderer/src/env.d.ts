/// <reference types="vite/client" />

interface Window {
  electron: any
  api: {
    selectFile: () => Promise<string | undefined>
    trimAudio: (filePath: string, duration: number) => Promise<any>
  }
}
