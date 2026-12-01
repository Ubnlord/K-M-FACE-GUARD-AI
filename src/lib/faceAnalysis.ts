import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision'

export type DetectedFace = {
  score: number
  x: number
  y: number
  width: number
  height: number
}

export type FaceAnalysis = {
  width: number
  height: number
  faces: DetectedFace[]
  annotatedPreview: string
}

let detectorPromise: Promise<FaceDetector> | null = null

async function getDetector(): Promise<FaceDetector> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
      )
      return FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      })
    })().catch((error) => {
      detectorPromise = null
      throw error
    })
  }
  return detectorPromise
}

export async function analyseFaces(file: File): Promise<FaceAnalysis> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a supported image file.')
  const bitmap = await createImageBitmap(file)
  try {
    const detector = await getDetector()
    const result = detector.detect(bitmap)
    const faces: DetectedFace[] = result.detections.map((detection) => {
      const box = detection.boundingBox
      return {
        score: detection.categories[0]?.score ?? 0,
        x: box ? box.originX : 0,
        y: box ? box.originY : 0,
        width: box ? box.width : 0,
        height: box ? box.height : 0,
      }
    }).filter((face) => face.width > 0 && face.height > 0)

    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Your browser cannot display the face-analysis preview.')
    context.drawImage(bitmap, 0, 0)
    context.lineWidth = Math.max(2, Math.round(bitmap.width / 240))
    context.strokeStyle = '#36e0a2'
    context.fillStyle = '#36e0a2'
    context.font = `bold ${Math.max(14, Math.round(bitmap.width / 35))}px sans-serif`
    faces.forEach((face, index) => {
      context.strokeRect(face.x, face.y, face.width, face.height)
      context.fillText(`FACE ${index + 1} · ${Math.round(face.score * 100)}%`, face.x, Math.max(18, face.y - 8))
    })

    return {
      width: bitmap.width,
      height: bitmap.height,
      faces,
      annotatedPreview: canvas.toDataURL('image/jpeg', 0.88),
    }
  } finally {
    bitmap.close()
  }
}
