/** Demo locations: the approved list (names and groupings exactly as supplied) plus the snapshot's older localities, unlisted. */
import { REF_LOCALITIES } from './referenceData'
import type { Locality } from './schema'

const APPROVED: [string, string][] = [
  ['Mumbai', 'Dahisar East|Dahisar West|Borivali East|Borivali West|Kandivali East|Kandivali West|Malad East|Malad West|Goregaon East|Goregaon West|Jogeshwari East|Jogeshwari West|Andheri East|Andheri West|Vile Parle East|Vile Parle West|Santacruz East|Santacruz West|Khar East|Khar West|Bandra East|Bandra West|Mahim|Mulund East|Mulund West|Bhandup East|Bhandup West|Kanjurmarg|Vikhroli|Ghatkopar East|Ghatkopar West|Powai|Kurla East|Kurla West|Chembur|Govandi|Mankhurd|Trombay|Sion|Matunga|Dadar East|Dadar West|Wadala|Antop Hill|Parel|Lower Parel|Worli|Prabhadevi|Byculla|Mazgaon|Agripada|Tardeo|Grant Road|Malabar Hill|Fort|Colaba|Churchgate|Marine Lines'],
  ['Thane', 'Thane West|Thane East|Ghodbunder Road|Majiwada|Manpada|Wagle Estate|Vartak Nagar|Lokmanya Nagar|Naupada|Kopri|Uthalsar|Pokhran Road|Kolshet|Kalwa|Mumbra|Diva|Kausa'],
  ['Mira-Bhayandar', 'Mira Road East|Mira Road West|Bhayandar East|Bhayandar West|Kashimira|Uttan|Navghar|Rai-Murdha'],
  ['Kalyan-Dombivli', 'Kalyan West|Kalyan East|Dombivli East|Dombivli West|Dombivli MIDC|Shahad|Khadakpada|Aadharwadi|Thakurli|Kopar|Manpada|Sagaon|Palava|Nilje'],
  ['Navi Mumbai', 'Airoli|Ghansoli|Kopar Khairane|Vashi|Sanpada|Juinagar|Nerul|Seawoods|CBD Belapur|Kharghar|Kamothe|New Panvel|Kalamboli|Ulwe|Dronagiri|Taloja'],
  ['Ulhasnagar', 'Ulhasnagar Camp 1–2|Ulhasnagar Camp 3|Ulhasnagar Camp 4|Ulhasnagar Camp 5'],
  ['Bhiwandi-Nizampur', 'Bhiwandi|Nizampur|Gauripada|Narpoli|Nagaon|Chavindra|Pogaon|Kaneri|Kamatghar|Fene|Temghar|Bhadwad'],
  ['Vasai-Virar', 'Vasai East|Vasai West|Vasai Road East|Vasai Road West|Naigaon East|Naigaon West|Nalasopara East|Nalasopara West|Virar East|Virar West|Navghar-Manikpur|Waliv|Pelhar|Chandansar|Achole'],
  ['Panvel', 'Panvel|New Panvel|Khanda Colony|Kalundre|Navade|Roadpali|Pushpak'],
  ['Ambernath', 'Ambernath East|Ambernath West|Kansai|Chikhloli|Palegaon|Javsai|Morivali|MIDC / Anand Nagar'],
  ['Alibag', 'Alibag|Varsoli|Chendhare|Kurul|Koliwada|Shribag|Vidya Nagar|Choul|Nagaon|Akshi|Kihim|Revdanda'],
  ['Palghar', 'Palghar East|Palghar West|Palghar Station|Mahim|Tembhode|Navali|Shirgaon|Satpati|Boisar|Saphale'],
]

export const SERVICE_AREAS = APPROVED.map(([area]) => area)

const rows: Locality[] = REF_LOCALITIES.map((l) => ({ ...l, is_listed: false }))
let nextId = Math.max(...rows.map((l) => l.locality_id)) + 1
for (const [city, names] of APPROVED) {
  for (const locality_name of names.split('|')) {
    const old = rows.find((l) => l.city === city && l.locality_name === locality_name)
    if (old) old.is_listed = true
    else rows.push({ locality_id: nextId++, locality_name, city, is_active: true, is_listed: true })
  }
}
export const DEMO_LOCALITIES: Locality[] = rows
