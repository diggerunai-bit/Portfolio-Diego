/** Nombre de cada aerolínea por su código: lastminute.com solo manda el código. */
const LIST =
  `FR Ryanair|RK Ryanair UK|VY Vueling|IB Iberia|I2 Iberia Express|YW Air Nostrum|UX Air Europa|V7 Volotea|NT Binter|E9 Iberojet|EB Wamos Air|PU Plus Ultra|2W World2Fly
U2 easyJet|EC easyJet Europe|DS easyJet Switzerland|W6 Wizz Air|W4 Wizz Air Malta|W9 Wizz Air UK|LS Jet2|BY TUI Airways|X3 TUIfly|DE Condor|EW Eurowings|4Y Discover Airlines
HV Transavia|TO Transavia France|AF Air France|KL KLM|BA British Airways|LH Lufthansa|LX SWISS|WK Edelweiss|OS Austrian Airlines|SN Brussels Airlines|AZ ITA Airways|EN Air Dolomiti|TP TAP Portugal|SP SATA Air Açores|S4 Azores Airlines
EI Aer Lingus|LM Loganair|LG Luxair|KM KM Malta Airlines|LO LOT|BT airBaltic|AY Finnair|SK SAS|DY Norwegian|D8 Norwegian Air Sweden|WF Widerøe|FI Icelandair|N0 Norse Atlantic|Z0 Norse Atlantic UK
A3 Aegean|OA Olympic Air|GQ SKY express|CY Cyprus Airways|JU Air Serbia|OU Croatia Airlines|FB Bulgaria Air|RO TAROM|H4 HiSky|QS Smartwings|TK Turkish Airlines|VF AJet|PC Pegasus|XQ SunExpress
AT Royal Air Maroc|3O Air Arabia Maroc|AH Air Algérie|TU Tunisair|BJ Nouvelair|MS EgyptAir|SM Air Cairo|E5 Air Arabia Egypt|ET Ethiopian Airlines|KQ Kenya Airways|SA South African Airways|WB RwandAir
EK Emirates|FZ flydubai|EY Etihad Airways|QR Qatar Airways|G9 Air Arabia|SV Saudia|XY flynas|GF Gulf Air|KU Kuwait Airways|WY Oman Air|RJ Royal Jordanian|ME Middle East Airlines|LY El Al|J2 Azerbaijan Airlines|HY Uzbekistan Airways|KC Air Astana
AA American Airlines|DL Delta|UA United Airlines|B6 JetBlue|AS Alaska Airlines|WN Southwest|NK Spirit|F9 Frontier|G4 Allegiant|HA Hawaiian Airlines|AC Air Canada|WS WestJet|TS Air Transat|PD Porter Airlines|AM Aeroméxico|Y4 Volaris|VB Viva
AV Avianca|P5 Wingo|CM Copa Airlines|LA LATAM|H2 SKY Airline|JA JetSMART|AR Aerolíneas Argentinas|G3 GOL|AD Azul|OB Boliviana de Aviación|CU Cubana|BF French bee|TX Air Caraïbes|SS Corsair
CA Air China|MU China Eastern|CZ China Southern|HU Hainan Airlines|3U Sichuan Airlines|MF Xiamen Airlines|ZH Shenzhen Airlines|HO Juneyao Air|9C Spring Airlines|CX Cathay Pacific|UO HK Express|HX Hong Kong Airlines|CI China Airlines|BR EVA Air|IT Tigerair Taiwan
JL Japan Airlines|NH ANA|MM Peach|GK Jetstar Japan|BC Skymark|KE Korean Air|OZ Asiana Airlines|7C Jeju Air|LJ Jin Air|TW T'way Air
SQ Singapore Airlines|TR Scoot|TG Thai Airways|VZ Thai Vietjet|FD Thai AirAsia|PG Bangkok Airways|VN Vietnam Airlines|VJ VietJet Air|MH Malaysia Airlines|AK AirAsia|D7 AirAsia X|OD Batik Air Malaysia|GA Garuda Indonesia|JT Lion Air|QG Citilink|PR Philippine Airlines|5J Cebu Pacific|Z2 Philippines AirAsia
AI Air India|IX Air India Express|6E IndiGo|SG SpiceJet|QP Akasa Air|UL SriLankan Airlines|QF Qantas|JQ Jetstar|VA Virgin Australia|NZ Air New Zealand|FJ Fiji Airways|VS Virgin Atlantic`;
const NAMES = new Map(LIST.split(/[|\n]/).map((x) => [x.slice(0, 2), x.slice(3).trim()]));
export const airlineName = (code: string, other = `Aerolínea ${code}`) => NAMES.get(code) ?? other;
