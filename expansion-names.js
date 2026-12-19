// This Is Lagos - street / expressway names for the expansion (pure data, no THREE).
// Real Lagos streets, districts and heroes, plus Nigerian first-name + surname combinations, so every new road gets its own name.

export const HIGHWAY_NAMES = [
  'Lekki-Epe Corridor Expressway', 'Lagos-Badagry Expressway', 'Ikorodu Expressway', 'Lagos-Ibadan Expressway', 'Third Mainland Link',
  'Eko Coastal Highway', 'Murtala Muhammed Expressway', 'Ahmadu Bello Highway', 'Oshodi-Apapa Expressway', 'Ojota-Ketu Expressway',
  'Ikorodu-Sagamu Road', 'Lagos-Abeokuta Corridor Highway', 'Ajah-Epe Link', 'Itoikin Highway', 'Ibeju-Lekki Expressway',
  'Dangote Highway', 'Atlantic Coastal Highway', 'Lagos-Calabar Coastal Highway', 'Victoria Island Bypass', 'Mainland Ring Road',
  'Funsho Williams Expressway', 'Bola Tinubu Highway', 'Babatunde Fashola Expressway', 'Alhaji Jakande Highway', 'Obafemi Awolowo Expressway',
  'Nnamdi Azikiwe Highway', 'Tafawa Balewa Expressway', 'Herbert Macaulay Highway', 'Ladoke Akintola Expressway', 'Moshood Abiola Highway',
  'Fela Kuti Expressway', 'Olusegun Obasanjo Highway', 'Adetokunbo Ademola Expressway', 'Gani Fawehinmi Highway', 'Oba Akran Expressway',
  'Eko Atlantic Expressway', 'Badagry Creek Highway', 'Ogun-Lagos Gateway Expressway', 'Sagamu Interchange Highway', 'Epe-Ijebu Ode Expressway',
  'Lagos-Shagamu Expressway', 'Apapa-Wharf Highway', 'Agege Motor Expressway', 'Ipaja Expressway', 'Abule Egba Link Highway',
];

const BASE = ['Adeola Odeku','Awolowo','Bode Thomas','Broad','Marina','Ahmadu Bello','Ozumba Mbadiwe','Kofo Abayomi','Akin Adesola','Idowu Taylor',
'Sanusi Fafunwa','Saka Tinubu','Ligali Ayorinde','Adetokunbo Ademola','Idejo','Karimu Kotun','Tiamiyu Savage','Muri Okunola','Eletu Odibo','Oniru',
'Admiralty','Fola Osibo','Ladoke Akintola','Allen','Opebi','Toyin','Oba Akran','Kudirat Abiola','Mobolaji Bank Anthony','Adeniyi Jones',
'Ikorodu','Funsho Williams','Oduduwa','Orisunbare','Isaac John','Ogunlana','Eric Moore','Adeniran Ogunsanya','Aguda','Ijesha',
'Badagry','Ikota','Chevron','Jakande','Osapa','Agungi','Ologolo','Ilasan','Igbo Efon','Orchid',
'Ajah','Abraham Adesanya','Sangotedo','Awoyaya','Lakowe','Bogije','Ibeju','Eleko','Akodo','Itamaga',
'Ijede','Imota','Odongunyan','Majidun','Agboyi','Ketu','Mile Twelve','Ojota','Maryland','Anthony',
'Gbagada','Soluyi','Oworonshoki','Bariga','Shomolu','Palmgrove','Onipanu','Fadeyi','Jibowu','Yaba',
'Sabo','Herbert Macaulay','Murtala Muhammed','Ikeja','Mobolaji Johnson','Isolo','Ejigbo','Oshodi','Mafoluku','Ilupeju',
'Town Planning','Ijaiye','Ogba','Ojodu','Berger','Magodo','Isheri','Ikosi','Alapere','Kosofe',
'Agidingbi','Ipaja','Egbeda','Alimosho','Iyana Ipaja','Abule Egba','Meiran','Command','Idimu','Egbe',
'Ikotun','Igando','Ijegun','Satellite Town','Festac','Amuwo','Ojo','Alaba','Iba','Okokomaiko',
'Mile Two','Ajegunle','Olodi','Tin Can','Wharf','Liverpool','Creek','Commercial','Burma','Ijora',
'Iganmu','Costain','Ebute Metta','Oyingbo','Iddo','Otto','Carter','Eko','Bourdillon','Glover',
'Alexander','Gerrard','Kingsway','Raymond Njoku','Osborne','Banana Island','Falomo','Awolowo Way','Obalende','Onikan',
'Lagos Island','Idumota','Balogun','Breadfruit','Tinubu','Campos','Apongbon','Martins','Nnamdi Azikiwe','Tafawa Balewa',
'Kakawa','Igbosere','Moloney','Okesuna','Ereko','Epetedo','Isale Eko','Oke Arin','Ita Faji','Offin',
'Ikoyi','Parkview','Dolphin','Lekki Phase One','Admiralty Way','Ologun Agbaje','Akin Ogunlewe','Ahmed Onibudo','Adetola','Tiamiyu',
'Ligali','Ajose Adeogun','Saka Jojo','Idowu Martins','Bishop Aboyade Cole','Sinari Daranijo','Water Corporation','Ahmadu Bello Way','Karimu Ikotun','Rasheed Alaba',
'Oyinkan Abayomi','Jide Oki','Louis Solomon','Ruxton','Walter Carrington','Elsie Femi Pearse','Zakariyau Mojeed','Bishop Oluwole','Aromire','Ogunsiji',
'Olu Holloway','Femi Okunnu','Wole Ariyo','Remi Olowude','Hakeem Dickson','Admiral Ayinla','Ogudu','Ojota Link','Ikorodu Link','Ajegunle Link',
'Ago Palace','Okota','Ajao Estate','Ago Okota','Oke Afa','Ire Akari','Ilasamaja','Mushin','Papa Ajao','Idi Oro',
'Ojuelegba','Surulere','Aguda Link','Bode Thomas Link','Adeniran','Randle','Itire','Ijesha Tedo','Ojuwoye','Orile',
'Coker','Agege','Pen Cinema','Dopemu','Oko Oba','Alagbado','Iju','Ishaga','Fagba','Ifako',
];

const FIRST = ['Adebayo','Ayodele','Babatunde','Chinedu','Dayo','Emeka','Femi','Gbenga','Hassan','Ibrahim','Jide','Kunle','Lanre','Musa','Niyi','Obinna','Olu','Segun','Tunde','Uche',
'Yemi','Zainab','Amaka','Bisi','Chioma','Damilola','Funke','Halima','Ife','Kemi','Lola','Nkechi','Folake','Sade','Titi','Wunmi','Ngozi','Bukola','Toyin','Yetunde'];
const LAST = ['Adeyemi','Balogun','Coker','Daramola','Eze','Fashola','Gomez','Hassan','Ibrahim','Johnson','Kuti','Lawal','Macaulay','Nwosu','Ogunbanjo','Pearse','Quadri','Rotimi','Salako','Thomas',
'Umar','Vaughan','Williams','Yusuf','Abiola','Bello','Cole','Dosunmu','Ekwueme','Folarin','George','Haastrup','Idowu','Jaiyeola','Kosoko','Ladipo','Mogaji','Ogunlesi','Phillips','Sanni'];
const SUFFIX = ['Street', 'Road', 'Close', 'Crescent', 'Avenue', 'Way', 'Lane', 'Drive'];

export function buildNamePool(used) {
  const pool = [], seen = new Set(used || []);
  const add = n => { if (!seen.has(n)) { seen.add(n); pool.push(n); } };
  // real names first (one suffix each), then the extra suffix variants, then person-name streets
  for (const s of ['Road', 'Street', 'Avenue', 'Way']) for (const b of BASE) add(`${b} ${s}`);
  for (const s of ['Close', 'Crescent', 'Lane', 'Drive']) for (const b of BASE) add(`${b} ${s}`);
  for (let i = 0; i < FIRST.length; i++) for (let j = 0; j < LAST.length; j++) add(`${FIRST[i]} ${LAST[(i * 7 + j) % LAST.length]} ${SUFFIX[(i + j) % SUFFIX.length]}`);
  return pool;
}
