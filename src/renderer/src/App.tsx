import { useState } from 'react'

function App(): JSX.Element {
  const [filePath, setFilePath] = useState<string>('')
  const [duration, setDuration] = useState<number>(120) // Default 2 minutes
  const [status, setStatus] = useState<string>('')

  const handleSelectFile = async () => {
    const path = await window.api.selectFile()
    if (path) {
      setFilePath(path)
    }
  }

  const handleTrim = async () => {
    if (!filePath) return
    setStatus('Trimming...')
    try {
      const result = await window.api.trimAudio(filePath, duration)
      setStatus(result.message)
    } catch (error) {
      setStatus('Error trimming audio')
      console.error(error)
    }
  }

  return (
    <div className="container mx-auto p-4">
      <h1 className="text-2xl font-bold mb-4">Audio Trimmer</h1>
      
      <div className="mb-4">
        <button 
          onClick={handleSelectFile}
          className="bg-blue-500 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded"
        >
          Select Audio File
        </button>
        {filePath && <p className="mt-2 text-gray-600">Selected: {filePath}</p>}
      </div>

      <div className="mb-4">
        <label className="block text-gray-700 text-sm font-bold mb-2">
          Split Duration (seconds)
        </label>
        <input 
          type="number" 
          value={duration} 
          onChange={(e) => setDuration(Number(e.target.value))}
          className="shadow appearance-none border rounded w-full py-2 px-3 text-gray-700 leading-tight focus:outline-none focus:shadow-outline"
        />
      </div>

      <button 
        onClick={handleTrim}
        disabled={!filePath}
        className={`bg-green-500 hover:bg-green-700 text-white font-bold py-2 px-4 rounded ${!filePath ? 'opacity-50 cursor-not-allowed' : ''}`}
      >
        Start Trimming
      </button>

      {status && <p className="mt-4 font-semibold">{status}</p>}
    </div>
  )
}

export default App
