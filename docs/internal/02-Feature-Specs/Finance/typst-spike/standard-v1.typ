#let d = json("snapshot.json")
#let b = d.branding
#assert(b.preset_id == "standard-v1" and b.font_id == "acp-sans-v1")
#let t = b.tokens
#let ink = rgb(t.primary_color)
#let shade = rgb(t.secondary_color)
#let s = d.seller
#let c = d.customer
#let credit = "original_document" in d
#let margin = d.tax_mode == "MARGIN_SCHEME"
#let title = if credit { "Stornorechnung" } else { "Rechnung" }
#let date(v) = v.slice(0,10).split("-").rev().join(".")
#let money(n) = {
  let parts = n.split(".")
  let digits = parts.first()
  if digits.len() > 3 { digits = digits.slice(0,-3) + "." + digits.slice(-3) }
  digits + "," + parts.last() + " €"
}
#set text(font:"Noto Sans",fallback:false,size:9pt,lang:"de")
#set par(leading:3pt)
#let band(key) = rect(width:100%,height:2mm,fill:(primary:ink,secondary:shade,"none":none).at(key))
#let bounded(value,w,lines) = context {
  let rest = value.replace(regex("\\s+")," ")
  for i in range(lines) {
    let n = rest.clusters().len()
    let suffix = ""
    while n > 0 and measure(text(size:8pt,rest.clusters().slice(0,n).join()+suffix)).width > w {
      n -= 1
      if i == lines - 1 { suffix = "…" }
    }
    block(width:w,height:4mm,spacing:0pt,text(size:8pt,rest.clusters().slice(0,n).join()+suffix))
    rest = rest.clusters().slice(n).join()
    if rest == "" { break }
  }
}
#set page(paper:"a4",margin:(x:16mm,top:32mm,bottom:28mm),header-ascent:5mm,footer-descent:5mm,header:[
  #band(t.header_band)
  #v(1mm)
  #grid(columns:(1fr,80mm),align:(left+horizon,right+horizon),
    image("logo.png",height:16mm,width:45mm,fit:"contain"),
    bounded(t.header_text,80mm,2))
],footer:[
  #band(t.footer_band)
  #v(1mm)
  #grid(columns:(100mm,1fr),align:(left,right),
    bounded(t.footer_text,100mm,1),text(size:8pt)[#d.invoice_number \ Seite #context counter(page).display((n,total)=>[#n von #total],both:true)])
])
#text(size:17pt,weight:"bold",fill:ink,title)
#grid(columns:(1fr,72mm),gutter:6mm,[
  *#s.name* \ #s.address_street · #s.address_zip #s.address_city · #s.country_iso \  Steuernummer #s.tax_number · USt-IdNr. #s.vat_id \  #s.email · #s.phone \  #s.bank_name · #s.bic \ IBAN #s.iban \  #text(size:8pt)[#s.registration_court · #s.registration_number \ #s.representatives]
],[
  *Belegnummer* \ #d.invoice_number \  Datum: #date(d.date) \ Fällig: #date(d.due_date) \  Leistung: #date(d.supply_date_from) – #date(d.supply_date_to) \  #if credit [*Ursprungsrechnung* \ #d.original_document.number \ vom #date(d.original_document.date) \ #d.original_document.reason]
])
#line(length:100%,stroke:shade+1pt)
#grid(columns:(1fr,1fr),[
  *Empfänger* \ #c.company_name \ #c.address_street \ #c.address_zip #c.address_city · #c.address_country \ #c.vat_id
],[
  *Fahrzeug* \ #d.vehicle.make #d.vehicle.model · #d.vehicle.year \ #d.vehicle.plate \ FIN #d.vehicle.vin
])
#table(columns:(1fr,15mm,26mm,26mm),align:(left,right,right,right),stroke:none,inset:2.5mm,
  fill:(_,y)=>if y==0 {shade} else if calc.odd(y) {ink.transparentize(94%)},
  table.header(..("Beschreibung","Menge","Einzelpreis","Gesamt").map(v=>text(weight:"bold",v))),
  ..d.items.map(it=>(it.description,it.quantity,money(it.unit_price),money(it.line_total))).flatten())
#block(breakable:false,width:100%)[
  #line(length:100%,stroke:ink+1pt)
  #if margin [
    Gebrauchtgegenstände/Sonderregelung – Differenzbesteuerung gemäß § 25a UStG.
  ] else [
    #align(right)[Netto #money(d.total_net) · USt. #d.tax_breakdown.first().rate.replace(".",",") % #money(d.total_tax)]
  ]
  #align(right)[*Gesamtbetrag #money(d.total_gross)*]
  #if not credit [#d.payment_terms.text]
  #for row in d.notes.split("\n") {block(text(row))}
]
