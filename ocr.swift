import AppKit
import Vision

// usage: ocr image.png  ->  JSON [{text, x, y, w, h}], fractions of the image, origin top-left
guard CommandLine.arguments.count == 2,
      let image = NSImage(contentsOfFile: CommandLine.arguments[1])?.cgImage(forProposedRect: nil, context: nil, hints: nil)
else { exit(1) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
try VNImageRequestHandler(cgImage: image).perform([request])
let lines: [[String: Any]] = (request.results ?? []).compactMap { result in
    guard let best = result.topCandidates(1).first else { return nil }
    let b = result.boundingBox
    return ["text": best.string, "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height]
}
print(String(data: try JSONSerialization.data(withJSONObject: lines), encoding: .utf8)!)
