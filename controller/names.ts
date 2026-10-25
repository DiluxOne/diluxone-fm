// Who walks in when a viewer says "soy Sofía" or "I'm John": a likely gender and age band from the first name, so
// the scene draws a woman, a man, a girl or an older man. Deterministic for the names below (common Spanish,
// English, Portuguese and Italian first names, and their usual short forms); a name that can go either way
// (Andrea, Alex, Sasha) or that isn't listed gets a pick. Whatever the message says about them ("una señora",
// "morocho con barba") wins over the name (controller/understand.ts reads it). Never skin tone or anything else.

export type Gender = "female" | "male";
export type AgeBand = "young" | "adult" | "older";
export type FromName = { gender: Gender; age: AgeBand };

const FEMALE = `
ana anita andreina agustina antonella antonela abril adriana alejandra alicia alma amalia amelia analia
angela angeles angie aurora barbara beatriz bea belen bianca brenda brisa camila cami candela cande carla
carlita carmen carolina caro catalina cata cecilia ceci celeste clara claudia constanza coni cristina cris
daiana dalma daniela debora delfina delfi diana dolores lola elena elisa eliana emilia emma esperanza
estefania estela eugenia euge eva fabiana fatima fernanda flavia florencia flor gabriela giuliana
guadalupe guada lupe helena ines irene isabel isabella isa jazmin jesica jimena josefina juana julia
julieta karina laura lara leila lila lorena lucia lu luciana lucila luisa luna magdalena malena manuela mara
marcela margarita maria mari marina marisa marta martina melina mercedes micaela mica milagros mili milena
miriam monica nadia natalia naty nerea noelia nora olivia paola patricia paula paulina pilar priscila rocio
romina rosa rosario sabrina sandra sara sofia sofi sol soledad sole susana tamara tatiana teresa valentina
valeria vale vanesa veronica vero victoria vicky violeta virginia ximena yamila yanina zoe mary jennifer
jenny linda elizabeth susan jessica sarah karen nancy lisa betty helen ashley kimberly emily michelle amanda
melissa stephanie rebecca sharon cynthia kathleen amy anna pamela nicole samantha katherine kate christine debra
rachel carolyn janet ava mia sophia abigail chloe grace lily ella hannah madison lauren megan joana
francisca leticia luana bruna larissa thais vitoria raquel juliana mariana aline simone vanessa renata
bia giulia chiara francesca alessia giorgia federica silvia roberta
`;
const MALE = `
juan juancho juanma pablo pedro pepe jose josé luis lucho carlos carlitos jorge diego martin martín mateo matias
mati facundo facu franco francisco gonzalo gonza guillermo guille hernan ignacio nacho joaquin joaco lucas
leandro lean leonardo leo lorenzo manuel manu marcelo marcos mariano maximiliano maxi miguel nicolas nico oscar
pablito ramiro rafael rafa ricardo roberto rodrigo rodri rogelio santiago santi sebastian seba sergio tomas tomi
tano valentin walter emiliano esteban fabian federico fede fernando gabriel gaston gustavo hector hugo ivan
javier javi julian julio lautaro lauti alejandro alberto alfredo andres angel antonio bautista benjamin bruno
cristian damian daniel dario david eduardo edu enrique ezequiel eze felipe gerardo german horacio jesus jonathan
agustin bauti thiago tiago benja ramon raul ruben salvador simon vicente victor john james robert michael
william richard joseph thomas charles christopher matthew anthony mark donald steven paul andrew joshua
kenneth kevin brian george edward ronald timothy jason jeffrey ryan jacob gary nicholas eric stephen larry
justin scott brandon frank gregory samuel raymond patrick jack tom tim mike bob bill joe ben max harry
oliver noah liam ethan joao guilherme vinicius caio paulo fabio diogo henrique giuseppe giovanni marco luca
alessandro francesco matteo davide riccardo stefano andrea
`;
// Either way: a pick, half and half.
const EITHER = `
ale dani gabi fer agus juli valen eli daniele emi fran andrea alex alexis sasha sacha ariel camille dominique
jean jordan kim mar noa pat robin sam uri gaby chris rene morgan taylor charlie
`;
// Names that today mostly belong to older people here: an older band is more likely.
const OLDER = `
rogelio norma elsa hilda nelida olga raquel amalia beatriz ernesto ramon raul alfredo alberto horacio aurelio
rosa marta haydee gladys estela teresa irma blanca ofelia dora delia zulema nelly mirta graciela susana enrique
hector oscar ruben eduardo rodolfo osvaldo norberto domingo
`;

const words = (s: string) => s.split(/\s+/).filter(Boolean);
const plain = (w: string) => w.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const NAMES = new Map<string, Gender | "either">();
for (const w of words(FEMALE)) NAMES.set(plain(w), "female");
for (const w of words(MALE)) if (!NAMES.has(plain(w))) NAMES.set(plain(w), "male");
for (const w of words(EITHER)) NAMES.set(plain(w), "either");
const OLDER_NAMES = new Set(words(OLDER).map(plain));
// Men's names that end in -a (Italian Luca and Nicola, Joshua, Bautista).
const MALE_IN_A = new Set(["luca", "nicola", "joshua", "bautista", "ezra", "jona"]);

// The first name, as the classifier gave it ("Juan Pablo" → "juan"), or the handle's leading letters ("sofi_88").
function firstName(name: string): string {
  return plain(name).split(/[^a-z]+/).find((w) => w.length >= 2) || "";
}

export function genderOf(name: string, rnd: () => number = Math.random): Gender {
  const first = firstName(name);
  const known = NAMES.get(first);
  if (known === "female" || known === "male") return known;
  if (known !== "either" && first.length >= 3) {
    if (MALE_IN_A.has(first)) return "male";
    if (/a$/.test(first)) return "female";
    if (/[oe]$/.test(first)) return "male";
  }
  return rnd() < 0.5 ? "female" : "male";
}

// Mostly adults; some young ones and some older ones, more older ones for names of another generation.
export function ageOf(name: string, rnd: () => number = Math.random): AgeBand {
  const older = OLDER_NAMES.has(firstName(name));
  const r = rnd();
  if (older) return r < 0.65 ? "older" : "adult";
  return r < 0.15 ? "young" : r < 0.85 ? "adult" : "older";
}

export function fromName(name: string, rnd: () => number = Math.random): FromName {
  return { gender: genderOf(name, rnd), age: ageOf(name, rnd) };
}
