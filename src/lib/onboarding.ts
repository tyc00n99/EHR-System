/**
 * Caregiver self-onboarding (Dec 14, 2026): the rules, with no database and no server code, so the
 * office strip, the phone flow and the tests share them. Client-safe.
 *
 * A link is either personal (one caregiver, one packet) or the agency's walk-in kiosk link (every
 * scan starts its own packet). A packet has four steps: ID, credentials, the anti-fraud
 * acknowledgment, then W-4 and direct deposit. The office approves a finished packet, which is
 * what creates the staff record.
 */

export const ONBOARDING_LANGUAGES = [
  { code: "en", nativeLabel: "English", badge: "EN" },
  { code: "so", nativeLabel: "Soomaali", badge: "SO" },
  { code: "hmn", nativeLabel: "Hmoob", badge: "HMN" },
  { code: "es", nativeLabel: "Español", badge: "ES" },
] as const;
export type OnboardingLang = (typeof ONBOARDING_LANGUAGES)[number]["code"];

export function isOnboardingLang(v: unknown): v is OnboardingLang {
  return typeof v === "string" && ONBOARDING_LANGUAGES.some((l) => l.code === v);
}
export const onboardingLanguage = (code: string | null | undefined) => ONBOARDING_LANGUAGES.find((l) => l.code === code) ?? ONBOARDING_LANGUAGES[0];

/** How long a personal link stays open. */
export const LINK_DAYS = [3, 7, 14] as const;
export const KIOSK_DAYS = 365;

/**
 * Minnesota Statutes, section 256B.4912, subdivision 1, the statement every waiver service provider
 * signs. This English text is what the caregiver signs; any translation shown beside it is a
 * reference only. Bump ACK_VERSION if the wording ever changes, so old signatures stay traceable.
 */
export const ACK_VERSION = "mn-256b.4912-2026-12";
export const ACK_ENGLISH =
  "It is a federal crime to provide materially false information on service billings for medical assistance or services provided under a federally approved waiver plan as authorized under Minnesota Statutes, sections 256B.0913, 256B.0915, 256B.092 and 256B.49.";

export const STEPS = ["id", "credentials", "ack", "pay"] as const;
export type OnboardingStep = (typeof STEPS)[number];

export interface PacketProgressInput {
  idDoneAt: Date | string | null;
  credentialsDoneAt: Date | string | null;
  ackSignedAt: Date | string | null;
  payDoneAt: Date | string | null;
}

/** Which of the four steps are done, in order. */
export function stepsDone(p: PacketProgressInput): Record<OnboardingStep, boolean> {
  return { id: !!p.idDoneAt, credentials: !!p.credentialsDoneAt, ack: !!p.ackSignedAt, pay: !!p.payDoneAt };
}

export function progressCount(p: PacketProgressInput): number {
  return Object.values(stepsDone(p)).filter(Boolean).length;
}

/** The first step still open, or null once all four are done. */
export function nextStep(p: PacketProgressInput): OnboardingStep | null {
  const d = stepsDone(p);
  return STEPS.find((s) => !d[s]) ?? null;
}

export type LinkState = "active" | "expired" | "revoked";
export function linkState(link: { expiresAt: Date | string; revokedAt: Date | string | null }, now: Date): LinkState {
  if (link.revokedAt) return "revoked";
  return new Date(link.expiresAt).getTime() <= now.getTime() ? "expired" : "active";
}

/** Median hours from opening the link to submitting the packet, over finished packets; null with none. */
export function medianCompletionHours(packets: { openedAt: Date | string | null; submittedAt: Date | string | null }[]): number | null {
  const hours = packets
    .filter((p) => p.openedAt && p.submittedAt)
    .map((p) => (new Date(p.submittedAt!).getTime() - new Date(p.openedAt!).getTime()) / 3_600_000)
    .filter((h) => h >= 0)
    .sort((a, b) => a - b);
  if (hours.length === 0) return null;
  const mid = Math.floor(hours.length / 2);
  return hours.length % 2 ? hours[mid] : (hours[mid - 1] + hours[mid]) / 2;
}

/** "2.4 hrs", "45 min", "1.5 days". */
export function fmtDuration(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${hours.toFixed(1)} hrs`;
  return `${(hours / 24).toFixed(1)} days`;
}

/** An ABA routing number: nine digits whose weighted sum (3, 7, 1) is a multiple of ten. */
export function routingValid(routing: string): boolean {
  if (!/^\d{9}$/.test(routing)) return false;
  const d = routing.split("").map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return sum % 10 === 0 && sum > 0;
}

export const accountValid = (account: string) => /^\d{4,17}$/.test(account);
export const ssnValid = (ssn: string) => /^\d{9}$/.test(ssn) && !/^(000|666|9)/.test(ssn) && ssn.slice(3, 5) !== "00" && ssn.slice(5) !== "0000";

/** Driver's license or state ID number as printed on a Minnesota card: a letter and 12 digits. Only the last four are kept. */
export function licenseLast4(number: string | null | undefined): string | null {
  const digits = (number ?? "").replace(/[^0-9A-Za-z]/g, "");
  return digits.length >= 4 ? digits.slice(-4).toUpperCase() : null;
}

/** The phone flow's words. English is the fallback for anything a language does not have. */
const TEXT = {
  en: {
    welcome: "Welcome to the team",
    choose: "Choose your language",
    start: "Start",
    step: "Step",
    of: "of",
    idTitle: "Your ID",
    idHelp: "Take a photo of the front of your driver's license or state ID. We read it and fill in the form. Check every line.",
    takePhoto: "Take a photo",
    reading: "Reading your ID",
    firstName: "First name", lastName: "Last name", dob: "Date of birth", gender: "Gender", address: "Street address", city: "City", state: "State", zip: "ZIP", phone: "Mobile phone", email: "Email",
    female: "Female", male: "Male", other: "Other",
    credTitle: "Background study and training",
    credHelp: "Upload your NETStudy 2.0 confirmation and any certificates you have (CPR, First Aid, training). Photos are fine.",
    netstudyDate: "Date you submitted NETStudy 2.0",
    addFile: "Add a file",
    ackTitle: "Billing integrity statement",
    ackHelp: "Minnesota requires everyone who provides waiver services to read and sign this statement.",
    ackEnglish: "English (this is what you sign)",
    ackReference: "Translation for reference",
    signName: "Type your full name to sign",
    sign: "Sign",
    payTitle: "W-4 and direct deposit",
    ssn: "Social Security number",
    filing: "Filing status", single: "Single or married filing separately", marriedJoint: "Married filing jointly", head: "Head of household",
    multipleJobs: "I have more than one job, or my spouse works",
    dependents: "Dependents amount ($)", otherIncome: "Other income ($)", deductions: "Deductions ($)", extra: "Extra withholding each paycheck ($)",
    routing: "Bank routing number", account: "Account number", checking: "Checking", savings: "Savings",
    continue: "Continue", back: "Back", submit: "Send to the office",
    doneTitle: "You're all set",
    doneBody: "The office will review your packet and call you about your first shift.",
    expired: "This link has expired or was turned off. Ask the office for a new one.",
  },
  so: {
    welcome: "Ku soo dhowow kooxda",
    choose: "Dooro luqaddaada",
    start: "Bilow",
    step: "Tallaabo",
    of: "ka mid ah",
    idTitle: "Aqoonsigaaga",
    idHelp: "Sawir dhinaca hore ee liisanka darawalnimada ama aqoonsiga gobolka. Waan akhrinaynaa oo foomka ayaan buuxinaynaa. Hubi sadar kasta.",
    takePhoto: "Sawir qaado",
    reading: "Waxaa la akhrinayaa aqoonsigaaga",
    firstName: "Magaca hore", lastName: "Magaca dambe", dob: "Taariikhda dhalashada", gender: "Jinsi", address: "Cinwaanka", city: "Magaalada", state: "Gobolka", zip: "ZIP", phone: "Taleefanka", email: "Iimayl",
    female: "Dheddig", male: "Lab", other: "Kale",
    credTitle: "Baaritaanka asalka iyo tababarka",
    credHelp: "Soo geli xaqiijinta NETStudy 2.0 iyo shahaadooyinka aad haysato (CPR, Gargaarka Degdegga, tababar). Sawirro waa la aqbalayaa.",
    netstudyDate: "Taariikhda aad soo gudbisay NETStudy 2.0",
    addFile: "Ku dar fayl",
    ackTitle: "Bayaanka daacadnimada biilasha",
    ackHelp: "Minnesota waxay u baahan tahay qof kasta oo bixiya adeegyada waiver inuu akhriyo oo saxiixo bayaankan.",
    ackEnglish: "Ingiriisi (kan ayaad saxiixaysaa)",
    ackReference: "Turjumaad tixraac ah",
    signName: "Qor magacaaga oo dhan si aad u saxiixdo",
    sign: "Saxiix",
    payTitle: "W-4 iyo lacag-dhigista tooska ah",
    ssn: "Lambarka Social Security",
    filing: "Xaaladda gudbinta", single: "Keli ama is-qabta oo gooni u gudbiya", marriedJoint: "Is-qabta oo wada gudbiya", head: "Madaxa qoyska",
    multipleJobs: "Waxaan leeyahay shaqo ka badan hal, ama xaaskayga/ninkayga wuu shaqeeyaa",
    dependents: "Qaddarka ku-tiirsanayaasha ($)", otherIncome: "Dakhli kale ($)", deductions: "Ka-goynta ($)", extra: "Ka-reebis dheeraad ah mushahar kasta ($)",
    routing: "Lambarka routing-ka bangiga", account: "Lambarka koontada", checking: "Checking", savings: "Savings",
    continue: "Sii wad", back: "Dib u noqo", submit: "U dir xafiiska",
    doneTitle: "Waad dhammaysay",
    doneBody: "Xafiisku wuu dib u eegi doonaa xirmadaada wuxuuna kuu soo wici doonaa shaqadaada ugu horreysa.",
    expired: "Xiriirkan wuu dhacay ama waa la xiray. Xafiiska ka codso mid cusub.",
  },
  hmn: {
    welcome: "Zoo siab txais tos koj rau pab neeg",
    choose: "Xaiv koj hom lus",
    start: "Pib",
    step: "Kauj ruam",
    of: "ntawm",
    idTitle: "Koj daim ID",
    idHelp: "Thaij duab sab xub ntiag ntawm koj daim ntawv tsav tsheb los sis daim ID xeev. Peb nyeem thiab sau daim ntawv rau koj. Kuaj txhua kab.",
    takePhoto: "Thaij duab",
    reading: "Tab tom nyeem koj daim ID",
    firstName: "Lub npe", lastName: "Lub xeem", dob: "Hnub yug", gender: "Poj niam txiv neej", address: "Chaw nyob", city: "Lub nroog", state: "Xeev", zip: "ZIP", phone: "Xov tooj", email: "Email",
    female: "Poj niam", male: "Txiv neej", other: "Lwm yam",
    credTitle: "Kev tshawb xyuas keeb kwm thiab kev cob qhia",
    credHelp: "Xa koj daim ntawv lees paub NETStudy 2.0 thiab cov ntawv pov thawj uas koj muaj (CPR, Kev Pab Thawj Zaug, kev cob qhia). Duab kuj siv tau.",
    netstudyDate: "Hnub koj xa NETStudy 2.0",
    addFile: "Ntxiv ib daim ntawv",
    ackTitle: "Daim ntawv cog lus txog kev ncaj ncees hauv kev them nqi",
    ackHelp: "Minnesota yuav kom txhua tus neeg uas muab kev pab waiver nyeem thiab kos npe rau daim ntawv no.",
    ackEnglish: "Lus Askiv (qhov no yog qhov koj kos npe)",
    ackReference: "Txhais lus rau koj nyeem xwb",
    signName: "Ntaus koj lub npe tag nrho los kos npe",
    sign: "Kos npe",
    payTitle: "W-4 thiab nyiaj xa ncaj qha rau tsev txhab nyiaj",
    ssn: "Tus naj npawb Social Security",
    filing: "Txoj kev sau se", single: "Ib leeg los sis sib yuav tab sis sau cais", marriedJoint: "Sib yuav thiab sau ua ke", head: "Tus thawj tsev neeg",
    multipleJobs: "Kuv muaj ntau tshaj ib txoj hauj lwm, los sis kuv tus txij nkawm ua hauj lwm",
    dependents: "Nyiaj rau cov neeg nyob hauv koj kev saib xyuas ($)", otherIncome: "Lwm cov nyiaj tau los ($)", deductions: "Nyiaj txiav tawm ($)", extra: "Nyiaj tuav ntxiv txhua daim tshev ($)",
    routing: "Tus naj npawb routing ntawm tsev txhab nyiaj", account: "Tus naj npawb account", checking: "Checking", savings: "Savings",
    continue: "Mus ntxiv", back: "Rov qab", submit: "Xa mus rau lub chaw ua hauj lwm",
    doneTitle: "Koj ua tiav lawm",
    doneBody: "Lub chaw ua hauj lwm yuav kuaj koj cov ntaub ntawv thiab hu rau koj txog koj thawj zaug ua hauj lwm.",
    expired: "Txoj kab txuas no tas sij hawm lawm los sis raug kaw lawm. Thov lub chaw ua hauj lwm ib txoj tshiab.",
  },
  es: {
    welcome: "Bienvenido al equipo",
    choose: "Elija su idioma",
    start: "Empezar",
    step: "Paso",
    of: "de",
    idTitle: "Su identificación",
    idHelp: "Tome una foto del frente de su licencia de conducir o identificación estatal. La leemos y llenamos el formulario. Revise cada línea.",
    takePhoto: "Tomar una foto",
    reading: "Leyendo su identificación",
    firstName: "Nombre", lastName: "Apellido", dob: "Fecha de nacimiento", gender: "Género", address: "Dirección", city: "Ciudad", state: "Estado", zip: "Código postal", phone: "Teléfono celular", email: "Correo electrónico",
    female: "Femenino", male: "Masculino", other: "Otro",
    credTitle: "Estudio de antecedentes y capacitación",
    credHelp: "Suba su confirmación de NETStudy 2.0 y los certificados que tenga (RCP, primeros auxilios, capacitación). Las fotos están bien.",
    netstudyDate: "Fecha en que envió NETStudy 2.0",
    addFile: "Agregar un archivo",
    ackTitle: "Declaración de integridad en la facturación",
    ackHelp: "Minnesota exige que toda persona que presta servicios de exención lea y firme esta declaración.",
    ackEnglish: "Inglés (esto es lo que usted firma)",
    ackReference: "Traducción de referencia",
    signName: "Escriba su nombre completo para firmar",
    sign: "Firmar",
    payTitle: "W-4 y depósito directo",
    ssn: "Número de Seguro Social",
    filing: "Estado civil para impuestos", single: "Soltero o casado que declara por separado", marriedJoint: "Casado que declara en conjunto", head: "Cabeza de familia",
    multipleJobs: "Tengo más de un trabajo, o mi cónyuge trabaja",
    dependents: "Monto por dependientes ($)", otherIncome: "Otros ingresos ($)", deductions: "Deducciones ($)", extra: "Retención adicional por cheque ($)",
    routing: "Número de ruta del banco", account: "Número de cuenta", checking: "Cheques", savings: "Ahorros",
    continue: "Continuar", back: "Atrás", submit: "Enviar a la oficina",
    doneTitle: "Todo listo",
    doneBody: "La oficina revisará su paquete y le llamará sobre su primer turno.",
    expired: "Este enlace venció o fue desactivado. Pida uno nuevo a la oficina.",
  },
} as const;

export type OnboardingText = { [K in keyof (typeof TEXT)["en"]]: string };
export function onboardingText(lang: string | null | undefined): OnboardingText {
  return isOnboardingLang(lang) ? TEXT[lang] : TEXT.en;
}
