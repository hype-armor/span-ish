/* Mexicanismos

   `words` are Mexico-vs-Spain pairs; entries where mx and sp match are
   shown but never drilled. `diminutives` are display-only. */

window.MX = window.MX || {};

window.MX.mexicanismos = [
  { mx: "carro", sp: "coche", en: "car", n: "Coche is understood but sounds foreign." },
  { mx: "computadora", sp: "ordenador", en: "computer", n: "Feminine in Mexico." },
  { mx: "celular", alts: ["cel"], sp: "móvil", en: "cell phone", n: "Often clipped to 'cel'." },
  { mx: "camión", sp: "autobús", en: "bus", n: "Not 'truck' — a truck is a camioneta or a troca." },
  { mx: "alberca", sp: "piscina", en: "swimming pool", n: "Piscina sounds clinical in Mexico." },
  { mx: "jugo", sp: "zumo", en: "juice", n: "Zumo is essentially unknown here." },
  { mx: "platicar", sp: "charlar", en: "to chat", n: "The noun is la plática." },
  { mx: "rentar", sp: "alquilar", en: "to rent", n: "Borrowed from English, and fully standard." },
  { mx: "boleto", sp: "billete", en: "bus ticket", n: "In Mexico, use boleto for a bus ticket. Billete there commonly means a banknote." },
  { mx: "popote", sp: "pajita", en: "drinking straw", n: "From Nahuatl popotl." },
  { mx: "chamba", sp: "curro", en: "job, work", n: "Chambear is the verb. Informal but everywhere." },
  {
    mx: "checar", sp: "comprobar", en: "to check",
    sub: "Type the two-syllable Mexican verb borrowed from English ‘check’.", n: "From English 'check'. Checa esto."
  },
  { mx: "lentes", sp: "gafas", en: "glasses", n: "Gafas marks you as having learned in Spain." },
  { mx: "pluma", sp: "bolígrafo", en: "pen", n: "Literally 'feather'." },
  { mx: "banqueta", sp: "acera", en: "sidewalk", n: "Elsewhere banqueta means a stool." },
  { mx: "elote", sp: "mazorca", en: "corn on the cob", n: "Nahuatl. Esquites is the same corn in a cup." },
  { mx: "chamarra", sp: "chaqueta", en: "jacket", n: "Chaqueta is vulgar slang in Mexico — avoid it." },
  { mx: "estacionarse", alts: ["estacionar"], sp: "aparcar", en: "to park", n: "Say estacionar el carro (park the car) or estacionarse aquí (park here). El estacionamiento is the parking lot." },
  {
    mx: "traer",
    sp: "llevar encima",
    en: "to have on you",
    n: "No traigo dinero — I don't have cash on me."
  }
];

window.MX.diminutives = [
  ["ahorita", "In a moment — softer and vaguer than ahora. Could mean now, could mean never."],
  ["un cafecito", "A little coffee. Friendlier than un café, and the same size cup."],
  ["tantito", "Just a bit. Espérame tantito — hang on a second."],
  ["cerquita", "Nice and close. Softens a distance that might disappoint."],
  ["rapidito", "Quickly, but framed as a small favor rather than an order."],
  ["gracias, jefecito", "A warm way to address a stranger doing you a service."]
];
