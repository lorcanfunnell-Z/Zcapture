// zCapture 3D builder (macOS 13 or later, Apple silicon).
// Turns one scan folder into a 3D model with Apple's own builder (PhotogrammetrySession, the same one Reality Composer uses).
// Only Apple frameworks: AVFoundation (frames from the videos), Vision + Core Image (straightening face photos), RealityKit (3D).
//
// Build once:   xcrun swiftc -O zc_build.swift -o zc_build
// Use:          ./zc_build "<scan folder>"                  one scan (the folder that holds originals/)
//               ./zc_build --all "~/3D Nacrol Application"  every scan that has no model yet
// Options:      --detail preview|reduced|medium|full|raw   (default full)   --faces-only   redo only the face photos
//               --per-second 2     frames kept per second of video (the sharpest of 3 looked at)
//               --frames-only      stop before the 3D step   --force   rebuild even if a model exists
//
// Writes, next to originals/:  frames/ (chosen video frames), faces/ (straightened face photos), model/<key>.usdz, build.json

import Foundation
import AVFoundation
import CoreImage
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Vision
import RealityKit

struct Failure: Error, CustomStringConvertible { let description: String; init(_ s: String) { description = s } }
let fm = FileManager.default
func say(_ s: String) { print(s); fflush(stdout) }

// ---------- options ----------
var detail = "full", perSecond = 2.0, framesOnly = false, force = false, facesOnly = false
var targets: [URL] = []
var argv = Array(CommandLine.arguments.dropFirst())
func takeValue(_ flag: String) -> String {
    guard !argv.isEmpty else { say("Missing value after \(flag)"); exit(2) }
    return argv.removeFirst()
}
func expand(_ p: String) -> URL { URL(fileURLWithPath: (p as NSString).expandingTildeInPath) }
var allRoot: URL? = nil
while !argv.isEmpty {
    let a = argv.removeFirst()
    switch a {
    case "--detail": detail = takeValue(a)
    case "--per-second": perSecond = max(0.5, Double(takeValue(a)) ?? 2)
    case "--frames-only": framesOnly = true
    case "--force": force = true
    case "--faces-only": facesOnly = true
    case "--all": allRoot = expand(takeValue(a))
    case "-h", "--help":
        say("Usage: zc_build <scan folder> | --all <NACROL folder>  [--detail full] [--per-second 2] [--frames-only] [--force]"); exit(0)
    default: targets.append(expand(a))
    }
}
func files(_ dir: URL) -> [URL] {
    ((try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? [])
        .sorted { $0.lastPathComponent < $1.lastPathComponent }
}
func hasModel(_ scan: URL) -> Bool { files(scan.appendingPathComponent("model")).contains { $0.pathExtension == "usdz" } }
if let root = allRoot {
    if let en = fm.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) {
        for case let u as URL in en {
            if u.path.contains("/_to_delete") { en.skipDescendants(); continue }
            if u.lastPathComponent == "originals" {
                let scan = u.deletingLastPathComponent()
                if force || !hasModel(scan) { targets.append(scan) }
                en.skipDescendants()
            }
        }
    }
    if targets.isEmpty { say("No scan without a model under \(root.path)."); exit(0) }
}
if targets.isEmpty { say("Give a scan folder, or --all <NACROL folder>. --help for more."); exit(2) }

// ---------- images ----------
func writeJPEG(_ img: CGImage, to url: URL, quality: Double = 0.92) throws {
    guard let d = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw Failure("cannot write \(url.path)") }
    CGImageDestinationAddImage(d, img, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    if !CGImageDestinationFinalize(d) { throw Failure("cannot write \(url.path)") }
}

/// Sharpness: variance of the Laplacian on a small grey copy. Higher is sharper.
func sharpness(_ img: CGImage) -> Double {
    let w = 320, h = max(8, Int(Double(img.height) * 320.0 / Double(max(1, img.width))))
    var px = [UInt8](repeating: 0, count: w * h)
    var result = 0.0
    px.withUnsafeMutableBytes { buf in
        guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                  space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
        ctx.interpolationQuality = .medium
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
        let p = buf.bindMemory(to: UInt8.self)
        var sum = 0.0, sum2 = 0.0, n = 0.0
        for y in 1..<(h - 1) {
            for x in 1..<(w - 1) {
                let i = y * w + x
                let l = Double(p[i - 1]) + Double(p[i + 1]) + Double(p[i - w]) + Double(p[i + w]) - 4 * Double(p[i])
                sum += l; sum2 += l * l; n += 1
            }
        }
        let m = sum / n
        result = sum2 / n - m * m
    }
    return result
}

/// Keeps the sharpest of 3 frames in every 1/perSecond of the video. Returns (files written, scores).
func extractFrames(_ video: URL, prefix: String, into dir: URL) async throws -> [(URL, Double)] {
    let asset = AVURLAsset(url: video)
    let dur = try await asset.load(.duration).seconds
    guard dur.isFinite, dur > 0 else { throw Failure("cannot read \(video.lastPathComponent)") }
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = CMTime(value: 1, timescale: 60)
    gen.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 60)
    let window = 1.0 / perSecond, looks = 3
    var out: [(URL, Double)] = []
    var t = 0.0
    while t < dur - 0.05 {
        var best: CGImage? = nil, bestScore = -1.0
        for k in 0..<looks {
            let tt = t + window * (Double(k) + 0.5) / Double(looks)
            if tt >= dur { break }
            guard let r = try? await gen.image(at: CMTime(seconds: tt, preferredTimescale: 600)) else { continue }
            let s = sharpness(r.image)
            if s > bestScore { best = r.image; bestScore = s }
        }
        if let b = best {
            let url = dir.appendingPathComponent(prefix + "_" + String(format: "%04d", out.count + 1) + ".jpg")
            try writeJPEG(b, to: url)
            out.append((url, bestScore))
        }
        t += window
    }
    return out
}

/// Size of the product (mm) from the zCapture catalog, used to check each face photo's proportions.
/// ZC_CATALOG overrides the path; otherwise ../data/catalog.json next to this tool.
func productSize(_ key: String) -> (w: Double, d: Double, h: Double)? {
    let env = ProcessInfo.processInfo.environment["ZC_CATALOG"]
    let exe = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath().deletingLastPathComponent()
    let path = env ?? exe.deletingLastPathComponent().appendingPathComponent("data/catalog.json").path
    guard let data = fm.contents(atPath: path), let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let items = j["items"] as? [[String: Any]], let it = items.first(where: { ($0["key"] as? String) == key }),
          let sz = it["size"] as? [String: Any], let w = sz["w"] as? Double, let d = sz["d"] as? Double, let h = sz["h"] as? Double else { return nil }
    return (w, d, h)
}

/// Finds the face in the photo and straightens it. A rectangle is accepted only if its proportions match the face
/// (within 10%) and, for side faces, it lies the long way across. The busy scan mat and the lid seam produce many
/// wrong rectangles (first real test, 6 Dec 2026), so without a size nothing is accepted. Returns a note for the report.
func straighten(_ src: URL, to dst: URL, face: String, size: (w: Double, d: Double, h: Double)?) -> String {
    guard var ci = CIImage(contentsOf: src, options: [.applyOrientationProperty: true]) else { return "could not read" }
    ci = ci.transformed(by: CGAffineTransform(translationX: -ci.extent.origin.x, y: -ci.extent.origin.y))
    guard let sz = size else { return "not used: no size yet to check the face's shape (the scan's colours fill it)" }
    let expected: Double, side: Bool
    switch face {
    case "top", "bottom": expected = max(sz.w, sz.d) / min(sz.w, sz.d); side = false
    case "front", "back": expected = max(sz.w, sz.h) / min(sz.w, sz.h); side = true
    default: expected = max(sz.d, sz.h) / min(sz.d, sz.h); side = true
    }
    var found: [VNRectangleObservation] = []
    for loose in [false, true] {
        let req = VNDetectRectanglesRequest()
        req.maximumObservations = loose ? 12 : 3
        req.minimumConfidence = loose ? 0.0 : 0.5
        req.minimumAspectRatio = 0.05
        req.maximumAspectRatio = 1.0
        req.minimumSize = loose ? 0.05 : 0.2
        req.quadratureTolerance = loose ? 45 : 35
        if (try? VNImageRequestHandler(ciImage: ci, options: [:]).perform([req])) != nil { found += req.results ?? [] }
    }
    let W = Double(ci.extent.width), H = Double(ci.extent.height)
    func dist(_ a: CGPoint, _ b: CGPoint) -> Double { hypot(Double(a.x - b.x) * W, Double(a.y - b.y) * H) }
    var best: VNRectangleObservation? = nil, bestArea = 0.0, bestAspect = 0.0
    for o in found {
        let wid = (dist(o.topLeft, o.topRight) + dist(o.bottomLeft, o.bottomRight)) / 2
        let hei = (dist(o.topLeft, o.bottomLeft) + dist(o.topRight, o.bottomRight)) / 2
        guard wid > 0, hei > 0 else { continue }
        let aspect = max(wid, hei) / min(wid, hei)
        if abs(aspect / expected - 1) > 0.10 { continue }
        if side && wid < hei { continue }
        let area = wid * hei / (W * H)
        if area > bestArea { best = o; bestArea = area; bestAspect = aspect }
    }
    guard let r = best, bestArea > 0.03, let f = CIFilter(name: "CIPerspectiveCorrection") else {
        return "not used: no rectangle with the face's shape (" + String(format: "%.2f", expected) + ":1) found (the scan's colours fill it)"
    }
    func v(_ p: CGPoint) -> CIVector { CIVector(x: p.x * CGFloat(W), y: p.y * CGFloat(H)) }
    f.setValue(ci, forKey: kCIInputImageKey)
    f.setValue(v(r.topLeft), forKey: "inputTopLeft"); f.setValue(v(r.topRight), forKey: "inputTopRight")
    f.setValue(v(r.bottomLeft), forKey: "inputBottomLeft"); f.setValue(v(r.bottomRight), forKey: "inputBottomRight")
    guard let o = f.outputImage, let cg = CIContext().createCGImage(o, from: o.extent) else { return "could not render" }
    do { try writeJPEG(cg, to: dst) } catch { return "could not write" }
    return "straightened (shape " + String(format: "%.2f", bestAspect) + ":1, expected " + String(format: "%.2f", expected) + ":1, " + String(format: "%.0f", bestArea * 100) + "% of the photo)"
}

// ---------- 3D ----------
func buildModel(images: URL, out: URL) async throws {
    guard PhotogrammetrySession.isSupported else { throw Failure("This Mac cannot run Apple's 3D builder (it needs Apple silicon or a strong graphics card).") }
    var cfg = PhotogrammetrySession.Configuration()
    cfg.sampleOrdering = .sequential       // frames come from walking round: neighbours overlap
    cfg.featureSensitivity = .high         // helps with smooth, plain surfaces
    cfg.isObjectMaskingEnabled = true      // keep the product, drop the table
    let session = try PhotogrammetrySession(input: images, configuration: cfg)
    let d: PhotogrammetrySession.Request.Detail
    switch detail {
    case "preview": d = .preview
    case "reduced": d = .reduced
    case "medium": d = .medium
    case "raw": d = .raw
    default: d = .full
    }
    try session.process(requests: [.modelFile(url: out, detail: d)])
    var last = -10
    loop: for try await output in session.outputs {
        switch output {
        case .requestProgress(_, let fraction):
            let p = Int(fraction * 100)
            if p >= last + 10 { say("    3D: \(p)%"); last = p }
        case .requestComplete(_, let result):
            if case .modelFile(let url) = result { say("    model saved: \(url.lastPathComponent)") }
        case .requestError(_, let error):
            throw Failure("Apple's builder stopped: \(error.localizedDescription)")
        case .invalidSample(let id, let reason):
            say("    frame \(id) not used: \(reason)")
        case .processingComplete:
            break loop
        case .processingCancelled:
            throw Failure("cancelled")
        default:
            break
        }
    }
}

// ---------- one scan ----------
func readManifest(_ originals: URL) -> [String: Any] {
    guard let m = files(originals).first(where: { $0.lastPathComponent.hasPrefix("zc_manifest") && $0.pathExtension == "json" }),
          let data = try? Data(contentsOf: m), let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
    return j
}
func shotId(_ u: URL) -> String {   // zc__<key>__<shot>__<time>.ext  ->  <shot>
    let parts = u.deletingPathExtension().lastPathComponent.components(separatedBy: "__")
    return parts.count >= 4 ? parts[2] : u.deletingPathExtension().lastPathComponent
}

func process(_ scanIn: URL) async {
    var scan = scanIn
    if scan.lastPathComponent == "originals" { scan = scan.deletingLastPathComponent() }
    let originals = scan.appendingPathComponent("originals")
    guard fm.fileExists(atPath: originals.path) else { say("No originals/ in \(scan.path)"); return }
    let started = Date()
    let item = readManifest(originals)["item"] as? [String: Any] ?? [:]
    let key = item["key"] as? String ?? scan.deletingLastPathComponent().deletingLastPathComponent().lastPathComponent
    say("\n\(item["name"] as? String ?? key)  ·  \(scan.lastPathComponent)")
    var report: [String: Any] = ["key": key, "scan": scan.path, "started": ISO8601DateFormatter().string(from: started), "detail": detail]
    let all = files(originals)
    let videos = all.filter { ["mov", "mp4", "m4v"].contains($0.pathExtension.lowercased()) }
    let photos = all.filter { ["jpg", "jpeg", "heic", "png"].contains($0.pathExtension.lowercased()) }

    // faces (boxes): straighten each one, checked against the product's size
    let size = productSize(key)
    let facesDir = scan.appendingPathComponent("faces")
    var faceNotes: [String: String] = [:]
    for p in photos {
        let id = shotId(p)
        guard id.hasPrefix("f_") || id.hasPrefix("in") else { continue }
        try? fm.createDirectory(at: facesDir, withIntermediateDirectories: true)
        let name = id.hasPrefix("f_") ? String(id.dropFirst(2)) : "inside"
        let dst = facesDir.appendingPathComponent(name + ".jpg")
        try? fm.removeItem(at: dst)
        faceNotes[name] = id.hasPrefix("f_") ? straighten(p, to: dst, face: name, size: size) : ((try? fm.copyItem(at: p, to: dst)) != nil ? "copied" : "not copied")
        say("  face \(name): \(faceNotes[name]!)")
    }
    report["faces"] = faceNotes
    if facesOnly {      // keep everything else from the last build, only the faces are redone
        let bj = scan.appendingPathComponent("build.json")
        var old = (try? JSONSerialization.jsonObject(with: Data(contentsOf: bj))) as? [String: Any] ?? [:]
        old["faces"] = faceNotes
        if let data = try? JSONSerialization.data(withJSONObject: old, options: [.prettyPrinted, .sortedKeys]) { try? data.write(to: bj) }
        say("  faces redone"); return
    }

    // frames from the walk-around videos
    let framesDir = scan.appendingPathComponent("frames")
    if force { try? fm.removeItem(at: framesDir) }
    try? fm.createDirectory(at: framesDir, withIntermediateDirectories: true)
    var frameInfo: [[String: Any]] = [], scored: [(URL, Double)] = []
    if files(framesDir).isEmpty {
        for v in videos {
            do {
                let got = try await extractFrames(v, prefix: shotId(v), into: framesDir)
                scored += got
                frameInfo.append(["video": v.lastPathComponent, "frames": got.count])
                say("  \(v.lastPathComponent): \(got.count) frames")
            } catch { say("  \(v.lastPathComponent): \(error)"); frameInfo.append(["video": v.lastPathComponent, "error": "\(error)"]) }
        }
        // drop frames far blurrier than the rest (moved too fast)
        let sorted = scored.map { $0.1 }.sorted()
        if sorted.count > 20 {
            let median = sorted[sorted.count / 2]
            let blurry = scored.filter { $0.1 < 0.3 * median }
            for (u, _) in blurry { try? fm.removeItem(at: u) }
            if !blurry.isEmpty { say("  \(blurry.count) blurry frames left out") }
            report["blurry_frames_left_out"] = blurry.count
        }
    } else { say("  frames/ already made: reusing it (use --force to redo)") }
    let frameCount = files(framesDir).filter { $0.pathExtension == "jpg" }.count
    report["videos"] = frameInfo; report["frames_used"] = frameCount
    if frameCount < 20 { say("  Only \(frameCount) frames: not enough for 3D (Apple's builder needs about 20 or more).") }

    if !framesOnly && frameCount >= 20 {
        let modelDir = scan.appendingPathComponent("model")
        try? fm.createDirectory(at: modelDir, withIntermediateDirectories: true)
        let out = modelDir.appendingPathComponent(key + ".usdz")
        if force { try? fm.removeItem(at: out) }
        do { try await buildModel(images: framesDir, out: out); report["model"] = out.path }
        catch { say("  \(error)"); report["error"] = "\(error)" }
    }
    report["minutes"] = (Date().timeIntervalSince(started) / 60 * 10).rounded() / 10
    if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]) {
        try? data.write(to: scan.appendingPathComponent("build.json"))
    }
    say("  done in \(report["minutes"]!) min")
}

// No top-level await (keeps the settings above plain globals): run the work in a task and keep the program alive.
Task {
    for t in targets { await process(t) }
    exit(0)
}
dispatchMain()
