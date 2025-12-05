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
    console.log(`[AudioProcessor] Detecting silence in ${filePath} (minSilenceLen=${minSilenceLen}, silenceThresh=${silenceThresh})`)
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
        .on('end', () => {
          console.log(`[AudioProcessor] Silence detection complete. Found ${silences.length} silences.`)
          resolve(silences)
        })
        .on('error', (err) => {
          console.error('[AudioProcessor] Error detecting silence:', err)
          reject(err)
        })
        .output('-') // Output to null
        .run()
    })
  }

  static calculateSplitPoints(silences: Silence[], totalDuration: number, targetChunkDuration: number): number[] {
    console.log(`[AudioProcessor] Calculating split points. Total duration: ${totalDuration}, Target chunk: ${targetChunkDuration}`)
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
        console.warn(`[AudioProcessor] No silence found between ${currentPos} and ${targetTime}. Hard cutting at ${targetTime}.`)
        splitPoints.push(targetTime)
        currentPos = targetTime
      } else {
        // Pick the silence closest to the end of the chunk
        const bestSilence = validSilences[validSilences.length - 1]
        
        // Cut in the middle of the silence
        const cutPoint = bestSilence.start + (bestSilence.duration / 2)
        console.log(`[AudioProcessor] Found silence at ${bestSilence.start} (duration: ${bestSilence.duration}). Cutting at ${cutPoint}.`)
        splitPoints.push(cutPoint)
        currentPos = cutPoint
      }
    }

    console.log(`[AudioProcessor] Split points calculated:`, splitPoints)
    return splitPoints
  }

  static async splitAudio(filePath: string, splitPoints: number[]): Promise<string> {
    const fileDir = dirname(filePath)
    const fileName = basename(filePath, extname(filePath))
    const outputDir = join(fileDir, `${fileName}_smart_trimmed`)
    
    console.log(`[AudioProcessor] Splitting audio into ${outputDir}`)
    
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir)
    }

    return new Promise((resolve, reject) => {
      // If no split points, just copy/process the single file
      if (splitPoints.length === 0) {
        const outputName = join(outputDir, `${fileName}_000${extname(filePath)}`)
        console.log(`[AudioProcessor] No split points. Processing single file to ${outputName}`)
        
        ffmpeg(filePath)
          .output(outputName)
          .on('stderr', (line) => console.log(`[FFmpeg] ${line}`))
          .on('end', () => {
             AudioProcessor.checkFileSize(outputName)
             resolve(outputDir)
          })
          .on('error', (err) => {
            console.error(`[AudioProcessor] Error processing single file:`, err)
            reject(err)
          })
          .run()
        return
      }

      // Use segment muxer for robust splitting
      const times = splitPoints.join(',')
      const outputPattern = join(outputDir, `${fileName}_%03d${extname(filePath)}`)
      
      console.log(`[AudioProcessor] Using segment muxer with times: ${times}`)
      
      ffmpeg(filePath)
        .outputOptions([
          '-f', 'segment',
          '-segment_times', times,
          '-reset_timestamps', '1'
        ])
        .output(outputPattern)
        .on('stderr', (line) => console.log(`[FFmpeg] ${line}`))
        .on('end', () => {
          console.log('[AudioProcessor] Splitting complete.')
          // Verify generated files
          fs.readdir(outputDir, (err, files) => {
            if (!err) {
              files.forEach(f => AudioProcessor.checkFileSize(join(outputDir, f)))
            }
            resolve(outputDir)
          })
        })
        .on('error', (err) => {
          console.error('[AudioProcessor] Splitting error:', err)
          reject(err)
        })
        .run()
    })
  }

  static checkFileSize(path: string) {
    try {
      const stats = fs.statSync(path)
      console.log(`[AudioProcessor] File ${basename(path)} created. Size: ${stats.size} bytes.`)
      if (stats.size <= 1024) {
        console.warn(`[AudioProcessor] WARNING: File ${basename(path)} is very small (${stats.size} bytes). This might indicate an error.`)
      }
    } catch (e) {
      console.error(`[AudioProcessor] Could not check size for ${path}`, e)
    }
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
