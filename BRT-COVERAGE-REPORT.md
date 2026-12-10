# BRT network - coverage report

* Lines: **122** (BUS 10 to BUS 134), buses: **777**
* Real stop locations in the city: **1442** (a stop location is a pair of shelters, one on each side of the road)
* Stop locations with a bus line: **1441** (**99.9%**), both shelters served by buses going each way
* Stop locations still without a bus: **1**: Mushin Road (road z5, block 21)
* Every line goes out on the right-hand lane, turns round inside its end junction and returns on the opposite lane of the same roads. A bus of each line reaches each of its stops every 4 minutes in each direction, and the doors stay open for 5 seconds.

## Checks made on the final network (tools/validate-network.mjs, independent of the planner)

* No two buses touch at any moment of the 4-minute picture (480 moments sampled): **0 touches** among 777 buses.
* Smallest gap between two buses at the same shelter: 10.4 s. Smallest gap between the two opposite shelters of a stop: 6.1 s (64 pairs are under 10 s; the lines planned first keep 10 s or more, the last dedicated lines at least 6 s).

## Lines

| Line | Colour | Buses | Stop locations | Front board (start ⇄ end street) | Lap |
|---|---|---|---|---|---|
| BUS 10 | Blue | 12 | 44 | Ojuelegba Road ⇄ Oba Sekumade Road | 48 min |
| BUS 11 | Yellow | 16 | 57 | Chevron Drive ⇄ Campbell Street | 64 min |
| BUS 12 | Red | 36 | 109 | King George V Road ⇄ Fola Osibo Road | 144 min |
| BUS 13 | Green | 34 | 108 | Bariga Road ⇄ Tokunboh Street | 136 min |
| BUS 14 | Orange | 28 | 90 | Toyin Street ⇄ Creek Road | 112 min |
| BUS 15 | Purple | 32 | 109 | Apongbon Street ⇄ Freedom Way | 128 min |
| BUS 16 | Teal | 26 | 81 | Oshodi-Apapa Expressway ⇄ Lugard Avenue | 104 min |
| BUS 17 | Pink | 29 | 90 | Balogun Street ⇄ Saka Tinubu Street | 116 min |
| BUS 18 | Brown | 15 | 42 | Allen Avenue ⇄ Ajose Adeogun Street | 60 min |
| BUS 19 | Lime | 12 | 37 | Obafemi Awolowo Way ⇄ Ifako-Ijaiye Road | 48 min |
| BUS 20 | Navy | 10 | 31 | Lekki-Epe Expressway ⇄ Ligali Ayorinde Street | 40 min |
| BUS 21 | Magenta | 13 | 33 | Kodesho Street ⇄ Costain Road | 52 min |
| BUS 22 | Cyan | 11 | 32 | Commercial Road ⇄ Abraham Adesanya Road | 44 min |
| BUS 23 | Grey | 9 | 23 | Burma Road ⇄ Ladipo Kasumu Street | 36 min |
| BUS 24 | Maroon | 8 | 26 | Orile Road ⇄ Bishop Aboyade Cole Street | 32 min |
| BUS 25 | Olive | 12 | 30 | Abraham Adesanya Road ⇄ Herbert Macaulay Way | 48 min |
| BUS 26 | Gold | 14 | 36 | Bode Thomas Street ⇄ Akerele Street | 56 min |
| BUS 27 | Indigo | 10 | 24 | Alapere Road ⇄ Admiralty Way | 40 min |
| BUS 28 | Coral | 13 | 31 | Ahmed Onibudo Street ⇄ Macgregor Road | 52 min |
| BUS 29 | Mint | 9 | 29 | Bourdillon Road ⇄ Commercial Avenue | 36 min |
| BUS 30 | Blue-White | 11 | 34 | Idowu Martins Street ⇄ Carter Bridge Road | 44 min |
| BUS 31 | Red-White | 8 | 23 | Adetokunbo Ademola Street ⇄ Admiralty Road | 32 min |
| BUS 32 | Green-White | 8 | 21 | Kodesho Street ⇄ Liverpool Road | 32 min |
| BUS 33 | Orange-White | 5 | 15 | Adeniyi Jones Avenue ⇄ Adeola Hopewell Street | 20 min |
| BUS 34 | Purple-White | 7 | 22 | King George V Road ⇄ Alexander Road | 28 min |
| BUS 35 | Teal-White | 5 | 17 | Amuwo Odofin Road ⇄ Mile 2 Road | 20 min |
| BUS 36 | Pink-White | 7 | 19 | Adeniran Ogunsanya Street ⇄ Shitta Street | 28 min |
| BUS 37 | Brown-White | 9 | 28 | Okokomaiko Road ⇄ Temple Road | 36 min |
| BUS 38 | Navy-White | 8 | 27 | Adeola Odeku Street ⇄ Broad Street | 32 min |
| BUS 39 | Maroon-White | 11 | 22 | Marina Street ⇄ Montgomery Road | 44 min |
| BUS 40 | Blue-Yellow | 6 | 17 | Martins Street ⇄ Saka Tinubu Street | 24 min |
| BUS 41 | Red-Yellow | 12 | 31 | Tincan Island Road ⇄ Oshodi Road | 48 min |
| BUS 42 | Green-Yellow | 11 | 25 | Obafemi Awolowo Way ⇄ Igbosere Road | 44 min |
| BUS 43 | Purple-Yellow | 3 | 10 | Medical Road ⇄ Oba Akinjobi Way | 12 min |
| BUS 44 | Teal-Yellow | 5 | 13 | Ojuelegba Road ⇄ Fola Osibo Road | 20 min |
| BUS 45 | Navy-Orange | 4 | 12 | Toyin Street ⇄ Tincan Island Road | 16 min |
| BUS 46 | Black-Yellow | 5 | 13 | Ikoyi Crescent ⇄ Adeola Hopewell Street | 20 min |
| BUS 47 | Black-White | 4 | 12 | Fola Osibo Road ⇄ Bourdillon Road | 16 min |
| BUS 48 | Grey-Orange | 4 | 10 | Okokomaiko Road ⇄ Command Road | 16 min |
| BUS 49 | Green-Orange | 4 | 10 | Adetokunbo Ademola Street ⇄ Saka Tinubu Street | 16 min |
| BUS 50 | Colour 41 | 6 | 12 | Glover Road ⇄ Ikoyi Crescent | 24 min |
| BUS 51 | Colour 42 | 5 | 13 | Opebi Road ⇄ Ozumba Mbadiwe Avenue | 20 min |
| BUS 52 | Colour 43 | 3 | 5 | Akin Adesola Street ⇄ King George V Road | 12 min |
| BUS 53 | Colour 44 | 5 | 13 | Fatai Atere Way ⇄ Oworonshoki Road | 20 min |
| BUS 54 | Colour 45 | 4 | 12 | Warehouse Road ⇄ Badore Road | 16 min |
| BUS 55 | Colour 46 | 5 | 8 | Lateef Jakande Road ⇄ Ifako-Ijaiye Road | 20 min |
| BUS 56 | Colour 47 | 4 | 8 | Idejo Street ⇄ Ikota Road | 16 min |
| BUS 57 | Colour 48 | 4 | 11 | Isaac Uwadiale Road ⇄ Ijora Causeway | 16 min |
| BUS 58 | Colour 49 | 5 | 12 | Onikan Road ⇄ Gerrard Road | 20 min |
| BUS 59 | Colour 50 | 4 | 11 | Idumota Road ⇄ Apongbon Street | 16 min |
| BUS 60 | Colour 51 | 4 | 11 | Oniru Estate Road ⇄ Igbosere Road | 16 min |
| BUS 61 | Colour 52 | 3 | 8 | Tejuosho Street ⇄ Iwaya Road | 12 min |
| BUS 62 | Colour 53 | 4 | 9 | Lawanson Road ⇄ Lawanson Road | 16 min |
| BUS 63 | Colour 54 | 3 | 7 | Abraham Adesanya Road ⇄ Agege Motor Road | 12 min |
| BUS 64 | Colour 55 | 4 | 12 | Ogombo Road ⇄ Costain Road | 16 min |
| BUS 65 | Colour 56 | 3 | 8 | Jibowu Street ⇄ Thorburn Avenue | 12 min |
| BUS 66 | Colour 57 | 4 | 9 | Kofo Abayomi Street ⇄ Ozumba Mbadiwe Avenue | 16 min |
| BUS 67 | Colour 58 | 5 | 13 | Montgomery Road ⇄ Thorburn Avenue | 20 min |
| BUS 68 | Colour 59 | 3 | 10 | Festac Link Road ⇄ Creek Road | 12 min |
| BUS 69 | Colour 60 | 5 | 12 | Martins Street ⇄ Wilmot Point Road | 20 min |
| BUS 70 | Colour 61 | 3 | 7 | Freedom Way ⇄ Allen Avenue | 12 min |
| BUS 71 | Colour 62 | 5 | 14 | Tinubu Street ⇄ Mile 2 Road | 20 min |
| BUS 72 | Colour 63 | 4 | 11 | Eko Bridge Road ⇄ Broad Street | 16 min |
| BUS 73 | Colour 64 | 3 | 7 | Martins Street ⇄ King George V Road | 12 min |
| BUS 74 | Colour 65 | 3 | 7 | Idowu Martins Street ⇄ Ikoyi Crescent | 12 min |
| BUS 75 | Colour 66 | 3 | 6 | Adeniyi Jones Avenue ⇄ Docemo Street | 12 min |
| BUS 76 | Colour 67 | 3 | 8 | Ikoyi Crescent ⇄ Jakande Roundabout Road | 12 min |
| BUS 77 | Colour 68 | 3 | 7 | Herbert Macaulay Way ⇄ Montgomery Road | 12 min |
| BUS 78 | Colour 69 | 3 | 9 | Eko Bridge Approach ⇄ Eko Bridge Road | 12 min |
| BUS 79 | Colour 70 | 6 | 11 | Turnbull Road ⇄ Ikotun-Egbe Road | 24 min |
| BUS 80 | Colour 71 | 4 | 11 | Orchid Road ⇄ Osborne Road | 16 min |
| BUS 81 | Colour 72 | 3 | 8 | Glover Road ⇄ Palmgrove Road | 12 min |
| BUS 82 | Colour 73 | 4 | 11 | Cooper Road ⇄ Macgregor Road | 16 min |
| BUS 83 | Colour 74 | 3 | 8 | Montgomery Road ⇄ Adetokunbo Ademola Street | 12 min |
| BUS 84 | Colour 75 | 3 | 5 | Gerrard Road ⇄ Yaba Road | 12 min |
| BUS 85 | Colour 76 | 3 | 7 | Ahmadu Bello Way ⇄ Sanusi Fafunwa Street | 12 min |
| BUS 86 | Colour 77 | 4 | 12 | Bishop Oluwole Street ⇄ Ogunlana Drive | 16 min |
| BUS 87 | Colour 78 | 3 | 6 | Ligali Ayorinde Street ⇄ Ahmadu Bello Way | 12 min |
| BUS 88 | Colour 79 | 3 | 6 | Akin Ogunlewe Street ⇄ Magodo Road | 12 min |
| BUS 89 | Colour 80 | 4 | 9 | Orile Road ⇄ Palmgrove Road | 16 min |
| BUS 90 | Colour 81 | 3 | 5 | Shomolu Road ⇄ Dopemu Road | 12 min |
| BUS 91 | Colour 82 | 3 | 8 | Docemo Street ⇄ Ogudu Road | 12 min |
| BUS 92 | Colour 83 | 4 | 13 | Ahmadu Bello Way ⇄ Adeola Odeku Street | 16 min |
| BUS 93 | Colour 84 | 3 | 6 | Nnamdi Azikiwe Street ⇄ Ijora Causeway | 12 min |
| BUS 94 | Colour 85 | 5 | 10 | Ijora Causeway ⇄ Ojo-Igbede Road | 20 min |
| BUS 95 | Colour 86 | 3 | 8 | Old Ojo Road ⇄ Akerele Street | 12 min |
| BUS 96 | Colour 87 | 4 | 12 | Allen Avenue ⇄ Magodo Road | 16 min |
| BUS 97 | Colour 88 | 3 | 5 | Mushin Road ⇄ Fatai Atere Way | 12 min |
| BUS 98 | Colour 89 | 3 | 8 | Ijesha Road ⇄ Kodesho Street | 12 min |
| BUS 99 | Colour 90 | 3 | 7 | Broad Street ⇄ Bourdillon Road | 12 min |
| BUS 100 | Colour 91 | 4 | 10 | Kodesho Street ⇄ Akoka Road | 16 min |
| BUS 101 | Colour 92 | 4 | 11 | Town Planning Way ⇄ Idimu-Ejigbo Road | 16 min |
| BUS 102 | Colour 93 | 3 | 6 | Idowu Martins Street ⇄ Karimu Kotun Street | 12 min |
| BUS 103 | Colour 94 | 3 | 7 | Badore Road ⇄ Burma Road | 12 min |
| BUS 104 | Colour 95 | 6 | 12 | Osborne Road ⇄ Okokomaiko Road | 24 min |
| BUS 105 | Colour 96 | 3 | 6 | Alexander Road ⇄ Admiralty Road | 12 min |
| BUS 106 | Colour 97 | 3 | 6 | Ogudu Road ⇄ Ogudu Road | 12 min |
| BUS 107 | Colour 98 | 3 | 5 | Town Planning Way ⇄ Dopemu Road | 12 min |
| BUS 108 | Colour 99 | 3 | 7 | Awolowo Road ⇄ Carter Bridge Road | 12 min |
| BUS 109 | Colour 100 | 3 | 6 | Karimu Kotun Street ⇄ Gerrard Road | 12 min |
| BUS 110 | Colour 101 | 3 | 7 | Admiralty Way ⇄ Alagomeji Street | 12 min |
| BUS 111 | Colour 102 | 3 | 7 | Walter Carrington Crescent ⇄ Allen Avenue | 12 min |
| BUS 112 | Colour 103 | 3 | 7 | Ikota Road ⇄ Command Road | 12 min |
| BUS 113 | Colour 104 | 3 | 6 | Ado Road ⇄ Wharf Road | 12 min |
| BUS 114 | Colour 105 | 3 | 6 | Nnamdi Azikiwe Street ⇄ Eko Bridge Approach | 12 min |
| BUS 115 | Colour 106 | 3 | 7 | Anthony Village Road ⇄ Idumota Road | 12 min |
| BUS 116 | Colour 107 | 3 | 6 | Docemo Street ⇄ Catholic Mission Street | 12 min |
| BUS 117 | Colour 108 | 3 | 5 | Jibowu Street ⇄ Oko Awo Street | 12 min |
| BUS 118 | Colour 109 | 3 | 7 | Admiralty Way ⇄ Commercial Road | 12 min |
| BUS 119 | Colour 110 | 3 | 8 | Ikorodu Road ⇄ Oko Awo Street | 12 min |
| BUS 120 | Colour 111 | 4 | 11 | Ikoyi Crescent ⇄ Alexander Road | 16 min |
| BUS 121 | Colour 112 | 3 | 6 | Igbosere Road ⇄ Jakande Roundabout Road | 12 min |
| BUS 122 | Colour 113 | 3 | 9 | Macgregor Road ⇄ Okokomaiko Road | 12 min |
| BUS 123 | Colour 114 | 3 | 7 | Ikorodu Road ⇄ Queens Drive | 12 min |
| BUS 124 | Colour 115 | 4 | 10 | Amuwo Odofin Road ⇄ Agege Motor Road | 16 min |
| BUS 125 | Colour 116 | 3 | 6 | Agidingbi Road ⇄ Thorburn Avenue | 12 min |
| BUS 127 | Colour 118 | 3 | 10 | Mile 2 Road ⇄ Funsho Williams Avenue | 12 min |
| BUS 128 | Colour 119 | 3 | 6 | Igbosere Road ⇄ King George V Road | 12 min |
| BUS 129 | Colour 120 | 3 | 7 | Odunlami Street ⇄ Breadfruit Street | 12 min |
| BUS 132 | Colour 123 | 3 | 7 | Ikosi Road ⇄ Toyin Street | 12 min |
| BUS 133 | Colour 124 | 3 | 7 | Marina Street ⇄ Lugard Avenue | 12 min |
| BUS 134 | Colour 125 | 4 | 9 | Eleke Crescent ⇄ Adeola Hopewell Street | 16 min |
