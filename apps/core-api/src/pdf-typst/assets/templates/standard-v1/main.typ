// The single document template (ADR-0055): lays out the block model of the snapshot.
#import "brand.typ": standard-v1

#let d = json("snapshot.json")
#assert(d.branding.preset_id == "standard-v1" and d.branding.font_id == "acp-sans-v1")
#set document(title: d.title, date: auto)
#show: standard-v1.with(d)

#let primary = rgb(d.branding.tokens.primary_color)
#let table-fill = rgb(d.branding.tokens.secondary_color)
// Any secondary colour is a valid theme, so the table header picks the label colour
// with the higher contrast (WCAG relative luminance).
#let label-color = {
  let (r, g, b, ..) = color.linear-rgb(table-fill).components()
  let luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 100%
  if (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) { black } else { white }
}
#let muted = rgb("#4b5563")

// Lets very long unbroken tokens (part numbers, URLs) wrap inside their cell.
#let wrappable(value) = value.replace(regex("[^\s\u{a0}]{40}"), m => m.text + "\u{200b}")
#let lines(value) = value.split("\n").map(line => block(spacing: 4pt, width: 100%, wrappable(line))).join()
#let to-align(value) = (left: left, center: center, right: right).at(value)
#let checkbox(checked) = box(
  width: 3.2mm,
  height: 3.2mm,
  stroke: 0.6pt + black,
  fill: if checked { black },
)

#let styled(value, style) = {
  if style == "strong" { text(weight: "bold", lines(value)) }
  else if style == "muted" { text(fill: muted, lines(value)) }
  else if style == "small" { text(size: 8pt, fill: muted, lines(value)) }
  else if style == "mono" { text(tracking: 0.6pt, lines(value)) }
  else { lines(value) }
}

// The text area between the margins of brand.typ. Content that cannot fit on one page must be
// breakable: an unbreakable block or row that is taller runs off the page and is lost.
#let body-width = if d.at("page", default: none) == "receipt-80" { 80mm - 2 * 4mm } else { 210mm - 2 * 16mm }
#let body-height = 297mm - if d.branding.letterhead { 34mm + 28mm } else { 16mm + 22mm }

#let render(b) = {
  let kind = b.type
  if kind == "title" {
    grid(
      columns: (1fr, auto),
      column-gutter: 6mm,
      align: (left + bottom, right + bottom),
      text(size: 17pt, weight: "bold", fill: primary, b.text),
      text(fill: muted, b.at("aside", default: "")),
    )
  } else if kind == "section" {
    block(sticky: true, below: 2mm, above: 4mm, width: 100%, inset: (bottom: 1.2mm), stroke: (bottom: 0.5pt + rgb("#e5e7eb")),
      text(size: 8.5pt, weight: "bold", fill: primary, upper(b.text)))
  } else if kind == "text" {
    align(to-align(b.at("align", default: "left")), styled(b.text, b.at("style", default: "normal")))
  } else if kind == "fields" {
    let placement = b.at("align", default: "left")
    let label-width = b.at("label_width_mm", default: none)
    align(to-align(placement), grid(
      columns: (if label-width == none { auto } else { label-width * 1mm }, if placement == "right" { auto } else { 1fr }),
      column-gutter: 3mm,
      row-gutter: 1.6mm,
      align: (left, to-align(placement)),
      ..b.rows.map(row => (text(weight: "bold", wrappable(row.label)), lines(row.value))).flatten(),
    ))
  } else if kind == "columns" {
    let widths = b.at("widths", default: none)
    grid(
      columns: if widths == none { (1fr,) * b.columns.len() } else { widths.map(w => w * 1fr) },
      column-gutter: 8mm,
      ..b.columns.map(column => column.map(render).join()),
    )
  } else if kind == "table" {
    // A short row moves to the next page as a whole; a tall one has to break. Only long cells are
    // measured, at the narrowest width a table gets (inside a box).
    let fixed = b.columns.map(c => if c.width_mm == none { 0mm } else { c.width_mm * 1mm }).sum()
    let flexible = b.columns.filter(c => c.width_mm == none).len()
    let tall(row) = b.columns.enumerate().any(((i, c)) => {
      let value = row.cells.at(i, default: "")
      if value.len() <= 200 and value.split("\n").len() <= 4 { return false }
      let width = if c.width_mm == none { (body-width - 6mm - fixed) / flexible } else { c.width_mm * 1mm }
      measure(width: width - 4mm, styled(value, row.at("style", default: "normal"))).height > body-height * 0.4
    })
    context table(
      columns: b.columns.map(c => if c.width_mm == none { 1fr } else { c.width_mm * 1mm }),
      align: b.columns.map(c => to-align(c.align) + top),
      stroke: (x: none, y: 0.4pt + rgb("#e5e7eb")),
      inset: (x: 2mm, y: 2mm),
      fill: (_, y) => if y == 0 { table-fill },
      table.header(..b.columns.map(c => text(size: 8pt, weight: "bold", fill: label-color, c.label))),
      ..b.rows.map(row => {
        if row.at("style", default: "normal") == "group" {
          // A second header level stays with its first row and repeats on every page of the group.
          (table.header(level: 2, table.cell(
            colspan: b.columns.len(),
            align: left,
            styled(row.cells.at(0, default: ""), "strong"),
          )),)
        } else {
          let breakable = tall(row)
          b.columns.enumerate().map(((i, c)) => table.cell(breakable: breakable, {
            if c.at("kind", default: "text") == "checkbox" { checkbox(false) }
            else { styled(row.cells.at(i, default: ""), row.at("style", default: "normal")) }
          }))
        }
      }).flatten(),
    )
  } else if kind == "totals" {
    align(right, block(breakable: false, width: calc.min(90mm, body-width), grid(
      columns: (1fr, auto),
      column-gutter: 4mm,
      row-gutter: 2mm,
      align: (left, right),
      ..b.rows.map(row => {
        let strong = row.at("strong", default: false)
        // From the ascender, so that the rule above the total stays clear of the figures.
        let cell(value) = if strong { text(size: 11pt, weight: "bold", top-edge: "ascender", value) } else { value }
        if strong {
          (grid.hline(stroke: 0.5pt + rgb("#9ca3af")), cell(row.label), cell(row.value))
        } else { (cell(row.label), cell(row.value)) }
      }).flatten(),
    )))
  } else if kind == "box" {
    block(width: 100%, inset: 3mm, radius: 1.5mm, fill: rgb("#f9fafb"), stroke: 0.5pt + rgb("#e5e7eb"),
      b.blocks.map(render).join())
  } else if kind == "keep" {
    // Kept on one page only when it fits on one.
    let content = b.blocks.map(render).join()
    context {
      let height = measure(width: body-width, block(width: 100%, content)).height
      block(width: 100%, breakable: height > body-height - 2mm, content)
    }
  } else if kind == "barcode" {
    let unit = b.width_mm * 1mm / b.modules
    let height = 13mm
    align(to-align(b.at("align", default: "right")), block(breakable: false, width: b.width_mm * 1mm, {
      block(width: 100%, height: height, fill: white, spacing: 1mm,
        for (x, width) in b.bars {
          place(top + left, dx: x * unit, rect(width: width * unit, height: height, fill: black, stroke: none))
        })
      align(center, text(size: 8pt, tracking: 0.8pt, b.value))
    }))
  } else if kind == "image" {
    align(to-align(b.at("align", default: "left")),
      image(b.name, width: b.width_mm * 1mm, height: b.height_mm * 1mm, fit: "contain"))
  } else if kind == "signature" {
    block(width: 100%, breakable: false, {
      block(width: 70mm, height: 18mm, spacing: 1mm,
        if b.image != none { align(left + bottom, image(b.image, width: 70mm, height: 18mm, fit: "contain")) })
      line(length: 70mm, stroke: 0.5pt)
      text(size: 8pt, fill: muted, lines(b.caption))
    })
  } else if kind == "checklist" {
    grid(
      columns: (auto, 1fr),
      column-gutter: 2mm,
      row-gutter: 2mm,
      ..b.items.map(item => (checkbox(item.checked), lines(item.label))).flatten(),
    )
  } else if kind == "gap" {
    v(b.mm * 1mm)
  } else if kind == "rule" {
    line(length: 100%, stroke: 0.5pt + rgb("#d1d5db"))
  } else if kind == "pagebreak" {
    pagebreak(weak: true)
  } else {
    panic("unknown block")
  }
}

#for b in d.blocks { render(b) }
