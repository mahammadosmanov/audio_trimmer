import ffmpeg from 'fluent-ffmpeg'
import { join, basename, extname, dirname } from 'path'
import * as fs from 'fs'

interface Silence {
  start: number
  end: number
  duration: number
}

export class AudioProcessor {
  static async detectSilence(filePath: string, minSilenceLen = 0.5, silenceThresh = -40): Promise<Silence[]> {
    return new Promise((resolve, reject) => {
      const silences: Silence[] = []
      let currentStart: number | null = null

      ffmpeg(filePath)
        .audioFilters(`silencedetect=n=${silenceThresh}dB:d=${minSilenceLen}`)
        .format('null')
        .on('stderr', (line: string) => {
          // Parse silence_start: 12.345
          const startMatch = line.match(/silence_start: (\d+(\.\d+)?)/)
          if (startMatch) {
            currentStart = parseFloat(startMatch[1])
          }

          // Parse silence_end: 14.567 | silence_duration: 2.222
          const endMatch = line.match(/silence_end: (\d+(\.\d+)?) \| silence_duration: (\d+(\.\d+)?)/)
          if (endMatch && currentStart !== null) {
            const end = parseFloat(endMatch[1])
            const duration = parseFloat(endMatch[3])
            silences.push({ start: currentStart, end, duration })
            currentStart = null
          }
        })
        .on('end', () => resolve(silences))
        .on('error', (err) => reject(err))
        .output('-') // Output to null
        .run()
    })
  }

  static calculateSplitPoints(silences: Silence[], totalDuration: number, targetChunkDuration: number): number[] {
    const splitPoints: number[] = []
    let currentPos = 0

    while (currentPos + targetChunkDuration < totalDuration) {
      const targetTime = currentPos + targetChunkDuration
      
      // Find the best silence to cut at
      // We look for a silence that starts BEFORE the target time, but is as close as possible
      // Ideally, we cut in the middle of the silence
      
      // Filter silences that start between currentPos and targetTime + small buffer (optional)
      // Actually, we want to cut BEFORE targetTime to stay under the limit if strict, 
      // or around targetTime if approximate. 
      // User said "trimming should be lesser than 2 minute", so strict limit.
      
      const validSilences = silences.filter(s => s.start > currentPos && s.start < targetTime)
      
      if (validSilences.length === 0) {
        // No silence found in this chunk. 
        // Fallback: Hard cut at targetTime or try to find next silence?
        // Let's hard cut for now if no silence found, or extend slightly if allowed.
        // But user wants < 2 mins. So hard cut is safer if no silence.
        // OR: we look back from targetTime.
        splitPoints.push(targetTime)
        currentPos = targetTime
      } else {
        // Pick the silence closest to the end of the chunk
        const bestSilence = validSilences[validSilences.length - 1]
        
        // Cut in the middle of the silence
        const cutPoint = bestSilence.start + (bestSilence.duration / 2)
        splitPoints.push(cutPoint)
        currentPos = cutPoint
      }
    }

    return splitPoints
  }

  static async splitAudio(filePath: string, splitPoints: number[]): Promise<string> {
    const fileDir = dirname(filePath)
    const fileName = basename(filePath, extname(filePath))
    const outputDir = join(fileDir, `${fileName}_smart_trimmed`)
    
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir)
    }

    // We need to split into chunks: 0 -> p1, p1 -> p2, p2 -> end
    const points = [0, ...splitPoints]
    // We don't strictly need the end point for the loop, ffmpeg handles duration
    
    // However, fluent-ffmpeg doesn't easily support multiple outputs with different start/duration in one command 
    // without complex filter graphs. 
    // Easiest way: run ffmpeg for each chunk. Parallelize if possible.
    
    const promises = points.map((start, index) => {
      return new Promise<void>((resolve, reject) => {
        const nextPoint = points[index + 1]
        const duration = nextPoint ? nextPoint - start : undefined // undefined means till end
        
        const outputName = join(outputDir, `${fileName}_${index.toString().padStart(3, '0')}${extname(filePath)}`)
        
        let command = ffmpeg(filePath).setStartTime(start)
        
        if (duration) {
          command = command.setDuration(duration)
        }
        
        command
          .output(outputName)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run()
      })
    })

    await Promise.all(promises)
    return outputDir
  }
  
  static async getDuration(filePath: string): Promise<number> {
    return new Promise((resolve, reject) => {
      ffmpeg.ffprobe(filePath, (err, metadata) => {
        if (err) reject(err)
        else resolve(metadata.format.duration || 0)
      })
    })
  }
}
