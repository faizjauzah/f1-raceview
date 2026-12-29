import type { ListedRace } from '../types'

/** Other names people know a circuit by, by its name in the race list. */
const CIRCUIT_NAMES: Record<string, string> = {
  Austin: 'COTA Circuit of the Americas Texas',
  Baku: 'Baku City Circuit',
  Catalunya: 'Circuit de Barcelona-Catalunya Montmeló',
  Hungaroring: 'Budapest Mogyoród',
  Imola: 'Autodromo Enzo e Dino Ferrari',
  Interlagos: 'Autódromo José Carlos Pace São Paulo',
  Jeddah: 'Jeddah Corniche Circuit',
  'Kuala Lumpur': 'Sepang International Circuit',
  'Las Vegas': 'Las Vegas Strip Circuit Nevada',
  Lusail: 'Lusail Losail International Circuit Doha',
  Madring: 'Madrid',
  Melbourne: 'Albert Park Circuit',
  'Mexico City': 'Autódromo Hermanos Rodríguez',
  Miami: 'Miami International Autodrome Gardens Florida',
  'Monte Carlo': 'Circuit de Monaco',
  Montreal: 'Circuit Gilles Villeneuve',
  Monza: 'Autodromo Nazionale Monza',
  Sakhir: 'Bahrain International Circuit',
  Shanghai: 'Shanghai International Circuit',
  Silverstone: 'Silverstone Circuit',
  Singapore: 'Marina Bay Street Circuit',
  'Spa-Francorchamps': 'Circuit de Spa-Francorchamps Stavelot',
  Spielberg: 'Red Bull Ring',
  Suzuka: 'Suzuka Circuit',
  'Yas Marina Circuit': 'Yas Island',
  Zandvoort: 'Circuit Zandvoort',
}

const COUNTRY_NAMES: Record<string, string> = {
  Brazil: 'Brazilian',
  Netherlands: 'Holland',
  'United Arab Emirates': 'UAE',
  'United Kingdom': 'UK Great Britain England',
  'United States': 'US USA America',
}

/** Lower-case words without accents, so `sao paulo` finds `São Paulo`. */
function words(text: string) {
  const plain = text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  return plain.split(/[^\p{Letter}\p{Number}]+/u).filter(Boolean)
}

/** Whether every word of the query starts a word that belongs to the race. */
export function matchesRace(race: ListedRace, query: string) {
  const known = words(
    [
      race.year,
      race.name,
      'GP',
      `Round ${race.round} R${race.round}`,
      race.circuitName,
      CIRCUIT_NAMES[race.circuitName],
      race.country,
      COUNTRY_NAMES[race.country],
    ].join(' '),
  )
  return words(query).every((word) =>
    // A round is a whole number: `round 1` is not round 12. A year may still be half typed.
    /^r?\d{1,2}$/.test(word) && word !== '20'
      ? known.includes(word)
      : known.some((candidate) => candidate.startsWith(word)),
  )
}
