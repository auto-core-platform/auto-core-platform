// standard-v1: logo, colour bands, bounded decorative texts, footer label, page counter and
// watermark. Every value from the snapshot is placed as text; nothing is evaluated as markup or code.

#let band(kind, tokens) = {
  let fill = (
    primary: rgb(tokens.primary_color),
    secondary: rgb(tokens.secondary_color),
    "none": none,
  ).at(kind)
  // Without `stroke: none` Typst outlines an unfilled rect in black.
  rect(width: 100%, height: 2mm, fill: fill, stroke: none)
}

// Lines of `width`, at most `max-lines` of them: the last one then ends with an ellipsis when text
// is left over. `max-lines: none` keeps every line.
#let bounded(value, width, max-lines) = context {
  let size = 8pt
  let fits(s) = measure(text(size: size, s)).width <= width
  let lines = ()
  for paragraph in value.split("\n") {
    let line = ""
    for word in paragraph.split(" ") {
      let candidate = if line == "" { word } else { line + " " + word }
      if fits(candidate) {
        line = candidate
      } else {
        if line != "" { lines.push(line) }
        line = ""
        for cluster in word.clusters() {
          if line != "" and not fits(line + cluster) {
            lines.push(line)
            line = cluster
          } else {
            line += cluster
          }
        }
      }
    }
    lines.push(line)
  }
  let limit = if max-lines == none { lines.len() } else { max-lines }
  let shown = lines.slice(0, calc.min(lines.len(), limit))
  if lines.len() > limit {
    let rest = shown.pop().clusters()
    while rest.len() > 0 and not fits(rest.join() + "…") { let _ = rest.pop() }
    shown.push(rest.join("") + "…")
  }
  for line in shown {
    block(width: width, height: 4mm, spacing: 0pt, text(size: size, line))
  }
}

#let page-counter(locale) = context {
  let (page-word, of-word) = if locale == "de" { ("Seite", "von") } else { ("Page", "of") }
  counter(page).display((n, total) => [#page-word #n #of-word #total], both: true)
}

#let standard-v1(d, body) = {
  let tokens = d.branding.tokens
  let letterhead = d.branding.letterhead
  set text(font: "Noto Sans", fallback: false, size: 9pt, lang: d.locale)
  set par(leading: 4pt)
  // Receipt paper has no header, footer or watermark; its length follows the content.
  if d.at("page", default: none) == "receipt-80" {
    set page(width: 80mm, height: auto, margin: (x: 4mm, top: 4mm, bottom: 8mm))
    set text(size: 8pt)
    body
  } else {
  set page(
    paper: "a4",
    margin: if letterhead { (x: 16mm, top: 34mm, bottom: 28mm) } else { (x: 16mm, top: 16mm, bottom: 22mm) },
    header-ascent: 5mm,
    footer-descent: 5mm,
    background: if d.watermark != none {
      rotate(-30deg, text(size: 84pt, weight: "bold", fill: rgb(160, 160, 160, 70), d.watermark))
    },
    header: if letterhead {
      band(tokens.header_band, tokens)
      v(1mm)
      grid(
        columns: (1fr, 80mm),
        align: (left + horizon, right + horizon),
        if d.branding.logo != none { image("logo.png", height: 16mm, width: 45mm, fit: "contain") },
        bounded(tokens.header_text, 80mm, 2),
      )
    },
    footer: {
      if letterhead {
        band(tokens.footer_band, tokens)
        v(1mm)
      }
      set text(size: 8pt, fill: rgb("#6b7280"))
      // The footer text takes the width the number and page counter leave, and is never cut.
      grid(
        columns: (1fr, auto),
        column-gutter: 6mm,
        align: (left, right),
        if letterhead { layout(cell => bounded(tokens.footer_text, cell.width, none)) } else { d.footer.label },
        {
          if letterhead { d.footer.label; linebreak() }
          if d.footer.page_numbers { page-counter(d.locale) }
        },
      )
    },
  )
  body
  }
}
