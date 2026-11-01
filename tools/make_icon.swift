// Erzeugt das App-Icon (AppIcon.icns) – Aufruf: swift tools/make_icon.swift <ausgabe.iconset>
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments[1])
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

func draw(size: CGFloat) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = size / 1024
    let ctx = NSGraphicsContext.current!.cgContext

    // Hintergrund (macOS-Squircle-Raster: 824px im 1024er Raster)
    let bg = NSBezierPath(roundedRect: NSRect(x: 100*s, y: 100*s, width: 824*s, height: 824*s), xRadius: 185*s, yRadius: 185*s)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -10*s), blur: 30*s, color: NSColor.black.withAlphaComponent(0.35).cgColor)
    NSColor(red: 0.10, green: 0.11, blue: 0.14, alpha: 1).setFill(); bg.fill()
    ctx.restoreGState()
    NSGradient(colors: [NSColor(red: 0.16, green: 0.19, blue: 0.25, alpha: 1), NSColor(red: 0.07, green: 0.08, blue: 0.10, alpha: 1)])!.draw(in: bg, angle: -90)

    // Isometrischer Würfel
    let c = CGPoint(x: 512*s, y: 500*s), r: CGFloat = 250*s
    let top = CGPoint(x: c.x, y: c.y + r), bottom = CGPoint(x: c.x, y: c.y - r)
    let ul = CGPoint(x: c.x - r*0.866, y: c.y + r*0.5), ur = CGPoint(x: c.x + r*0.866, y: c.y + r*0.5)
    let ll = CGPoint(x: c.x - r*0.866, y: c.y - r*0.5), lr = CGPoint(x: c.x + r*0.866, y: c.y - r*0.5)
    func poly(_ pts: [CGPoint], _ color: NSColor) {
        let p = NSBezierPath(); p.move(to: pts[0]); pts.dropFirst().forEach { p.line(to: $0) }; p.close()
        color.setFill(); p.fill()
        NSColor(white: 1, alpha: 0.9).setStroke(); p.lineWidth = 10*s; p.lineJoinStyle = .round; p.stroke()
    }
    poly([c, ul, top, ur], NSColor(red: 0.55, green: 0.75, blue: 1.0, alpha: 1))
    poly([c, ur, lr, bottom], NSColor(red: 0.20, green: 0.45, blue: 0.85, alpha: 1))
    poly([c, bottom, ll, ul], NSColor(red: 0.32, green: 0.58, blue: 0.95, alpha: 1))

    // Maßlinie
    let y = 195*s
    let p = NSBezierPath(); p.lineWidth = 14*s; p.lineCapStyle = .round
    p.move(to: CGPoint(x: ll.x, y: y)); p.line(to: CGPoint(x: lr.x, y: y))
    p.move(to: CGPoint(x: ll.x, y: y - 30*s)); p.line(to: CGPoint(x: ll.x, y: y + 30*s))
    p.move(to: CGPoint(x: lr.x, y: y - 30*s)); p.line(to: CGPoint(x: lr.x, y: y + 30*s))
    NSColor(red: 1.0, green: 0.72, blue: 0.20, alpha: 1).setStroke(); p.stroke()

    NSGraphicsContext.restoreGraphicsState()
    return rep
}

for base in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let px = CGFloat(base * scale)
        let name = scale == 1 ? "icon_\(base)x\(base).png" : "icon_\(base)x\(base)@2x.png"
        try! draw(size: px).representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent(name))
    }
}
