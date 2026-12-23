#import "brand.typ": standard-v1

#let d = json("snapshot.json")
#assert(d.branding.preset_id == "standard-v1" and d.branding.font_id == "acp-sans-v1")
#set document(title: d.document_number, date: auto)
#show: standard-v1.with(d)

#let labels = if d.locale == "de" {
  ("Beschreibung", "Menge", "Einzelpreis", "Gesamt")
} else {
  ("Description", "Quantity", "Unit price", "Total")
}
// Any secondary colour is a valid theme, so the table header picks the label colour
// with the higher contrast (WCAG relative luminance).
#let header-fill = rgb(d.branding.tokens.secondary_color)
#let label-color = {
  let (r, g, b, ..) = color.linear-rgb(header-fill).components()
  let luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 100%
  if (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) { black } else { white }
}
#let lines(value) = value.split("\n").map(line => block(spacing: 3pt, line)).join()

#text(size: 17pt, weight: "bold", fill: rgb(d.branding.tokens.primary_color), d.title)

#d.document_number · #d.issued_on

#for row in d.recipient { block(spacing: 3pt, row) }

#table(
  columns: (1fr, 18mm, 28mm, 28mm),
  align: (left, right, right, right),
  stroke: none,
  inset: 2.5mm,
  fill: (_, y) => if y == 0 { header-fill },
  table.header(..labels.map(label => text(weight: "bold", fill: label-color, label))),
  ..d.items.map(item => (lines(item.description), item.quantity, item.unit_price, item.total)).flatten(),
)

#lines(d.notes)
