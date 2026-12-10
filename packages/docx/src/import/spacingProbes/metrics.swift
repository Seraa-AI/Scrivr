import CoreText
for (name, size) in [("ArialMT",11.0),("Calibri",11.0),("TimesNewRomanPSMT",12.0),("CourierNewPSMT",11.0),("Georgia",11.0),("Verdana",10.0),("Cambria",11.0),("BookAntiqua",11.0)] {
  let f = CTFontCreateWithName(name as CFString, CGFloat(size), nil)
  let a = CTFontGetAscent(f), d = CTFontGetDescent(f), l = CTFontGetLeading(f)
  print(String(format: "%@ asc %.2f desc %.2f lead %.2f  a+d %.2f  a+d+l %.2f  (a+d)*1.2 %.2f", CTFontCopyFullName(f) as String, a, d, l, a+d, a+d+l, (a+d)*1.2))
}
