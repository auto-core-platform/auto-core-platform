// standard-v1: logo, colour bands, bounded decorative texts and page counter.
// Every value from the snapshot is placed as text; nothing is evaluated as markup or code.

#let band(kind, tokens) = {
  let fill = (
    primary: rgb(tokens.primary_color),
    secondary: rgb(tokens.secondary_color),
    "none": none,
  ).at(kind)
  rect(width: 100%, height: 2mm, fill: fill)
}

// At most `max-lines` lines of `width`; the last line ends with an ellipsis when text is left over.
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
  let shown = lines.slice(0, calc.min(lines.len(), max-lines))
  if lines.len() > max-lines {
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
  set text(font: "Noto Sans", fallback: false, size: 9pt, lang: d.locale)
  set par(leading: 3pt)
  set page(
    paper: "a4",
    margin: (x: 16mm, top: 34mm, bottom: 28mm),
    header-ascent: 5mm,
    footer-descent: 5mm,
    header: {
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
      band(tokens.footer_band, tokens)
      v(1mm)
      grid(
        columns: (100mm, 1fr),
        align: (left, right),
        bounded(tokens.footer_text, 100mm, 1),
        text(size: 8pt)[#d.document_number \ #page-counter(d.locale)],
      )
    },
  )
  body
}
