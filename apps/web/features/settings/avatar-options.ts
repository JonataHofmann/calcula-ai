import type { AvatarConfig } from 'pinecone-avatars';

type Labels<K extends keyof AvatarConfig> = Record<AvatarConfig[K], string>;

export const BACKGROUND_LABELS: Labels<'background'> = {
  babyBlue: 'Azul bebê',
  coralRed: 'Coral',
  darkGray: 'Cinza escuro',
  lightGray: 'Cinza claro',
  mintGreen: 'Verde menta',
  pastelGreen: 'Verde pastel',
  peach: 'Pêssego',
  softPink: 'Rosa suave',
};

export const TSHIRT_LABELS: Labels<'tshirt'> = {
  amber: 'Âmbar',
  blue: 'Azul',
  charcoal: 'Grafite',
  green: 'Verde',
  orange: 'Laranja',
  pink: 'Rosa',
  raspberry: 'Framboesa',
  white: 'Branca',
  yellow: 'Amarela',
};

export const EXPRESSION_LABELS: Labels<'expression'> = {
  angry: 'Bravo',
  focused: 'Concentrado',
  furious: 'Furioso',
  happy: 'Feliz',
  laughing: 'Rindo',
  sad: 'Triste',
  shocked: 'Chocado',
  sideGlance: 'Olhar de lado',
  sleepy: 'Sonolento',
  starry: 'Deslumbrado',
  suspicious: 'Desconfiado',
  tired: 'Cansado',
  worried: 'Preocupado',
};

export const HAIR_LABELS: Labels<'hair'> = {
  afroPuffs: 'Afro puffs',
  asymmetricBuns: 'Coques assimétricos',
  bob: 'Chanel',
  bobSidePart: 'Chanel com risca lateral',
  bowlCut: 'Corte tigela',
  braids: 'Tranças',
  bunnyEars: 'Orelhas de coelho',
  curlyHeadband: 'Cacheado com tiara',
  curlyMessy: 'Cacheado bagunçado',
  curlyPigtails: 'Maria-chiquinhas cacheadas',
  curlyPuff: 'Puff cacheado',
  fullCurly: 'Cacheado volumoso',
  longAfro: 'Black power longo',
  longPeak: 'Longo com topete',
  longStraight: 'Longo liso',
  messyArtistic: 'Artístico bagunçado',
  pigtailBuns: 'Coques duplos',
  shortBuns: 'Coques curtos',
  shortBuzz: 'Raspado',
  shortCurly: 'Curto cacheado',
  sideBangs: 'Franja lateral',
  spaceBuns: 'Coques espaciais',
  spikyEarmuffs: 'Espetado com protetor',
  tinyBun: 'Coquinho',
  topKnot: 'Coque no topo',
  wavyCenterPart: 'Ondulado com risca ao meio',
  wavyPuffs: 'Puffs ondulados',
};
