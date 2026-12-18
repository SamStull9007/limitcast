// Draws the app icon: a dark tile, a usage gauge and the lime L. Usage: swift make-icon.swift out.png
import AppKit

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"
let size = 1024
guard let rep = NSBitmapImageRep(
  bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
  hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
), let context = NSGraphicsContext(bitmapImageRep: rep) else { fatalError("no bitmap") }
NSGraphicsContext.current = context

let lime = NSColor(srgbRed: 173 / 255, green: 242 / 255, blue: 107 / 255, alpha: 1)
let tile = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 185, yRadius: 185)
NSGradient(
  starting: NSColor(srgbRed: 30 / 255, green: 35 / 255, blue: 40 / 255, alpha: 1),
  ending: NSColor(srgbRed: 14 / 255, green: 16 / 255, blue: 18 / 255, alpha: 1)
)?.draw(in: tile, angle: -90)
NSColor(srgbRed: 48 / 255, green: 54 / 255, blue: 61 / 255, alpha: 1).setStroke()
tile.lineWidth = 6
tile.stroke()

let center = NSPoint(x: 512, y: 512)
func arc(_ from: CGFloat, _ to: CGFloat, _ color: NSColor) {
  let path = NSBezierPath()
  path.appendArc(withCenter: center, radius: 290, startAngle: from, endAngle: to, clockwise: true)
  path.lineWidth = 58
  path.lineCapStyle = .round
  color.setStroke()
  path.stroke()
}
arc(225, -45, NSColor(srgbRed: 42 / 255, green: 48 / 255, blue: 55 / 255, alpha: 1))
arc(225, 225 - 0.72 * 270, lime)

let letter = NSAttributedString(string: "L", attributes: [
  .font: NSFont.systemFont(ofSize: 400, weight: .heavy),
  .foregroundColor: lime,
])
let box = letter.size()
letter.draw(at: NSPoint(x: center.x - box.width / 2, y: center.y - box.height / 2 - 10))

NSGraphicsContext.current = nil
guard let png = rep.representation(using: .png, properties: [:]) else { fatalError("no png") }
try png.write(to: URL(fileURLWithPath: out))
