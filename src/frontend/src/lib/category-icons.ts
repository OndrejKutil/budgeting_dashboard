/**
 * Category icons (option D in docs/specs/ui-polish.md §6): a Lucide line icon on a neutral tile.
 *
 * A category stores a Lucide name in `icon` (dim_categories_users.icon). Only the names listed
 * here are rendered -- imported one by one so the bundle carries these ~70 icons, not all of
 * Lucide -- and a missing or unknown name falls back to one chosen from the category's name, so
 * every category always has an icon, also before the migration has run.
 */

import {
  Apple, ArrowDownLeft, ArrowLeftRight, Award, Baby, Backpack, BaggageClaim, Banknote, Bath, Beer,
  Bike, Bitcoin, BookOpen, Briefcase, Building2, Bus, Camera, Car, Cat, ChartPie, Circle, Coffee,
  Coins, Cpu, CreditCard, Dog, Dumbbell, Ellipsis, Film, Flag, Flower2, Fuel, Gamepad2, Gift,
  GraduationCap, HandCoins, HandHeart, Handshake, Headphones, Heart, Hourglass, House, Landmark,
  Laptop, LifeBuoy, MonitorPlay, Music, Package, PaintRoller, Percent, PiggyBank, Pill, Pizza,
  Plane, Receipt, Scissors, ShieldCheck, Shirt, ShoppingBag, ShoppingCart, Smartphone, Sofa,
  Sparkles, SprayCan, Stethoscope, Syringe, Tag, Ticket, Train, TramFront, TrendingUp, Truck, Tv,
  Users, UtensilsCrossed, Vault, Wallet, Wine, Wrench, Zap,
  type LucideIcon,
} from 'lucide-react';

/** Every icon a category can have, in the order the picker shows them. */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  // money in
  briefcase: Briefcase, handshake: Handshake, 'hand-coins': HandCoins, 'hand-heart': HandHeart,
  percent: Percent, landmark: Landmark, award: Award, tag: Tag, 'arrow-down-left': ArrowDownLeft,
  banknote: Banknote, coins: Coins, wallet: Wallet, 'credit-card': CreditCard,
  // food
  'shopping-cart': ShoppingCart, 'shopping-bag': ShoppingBag, apple: Apple, coffee: Coffee,
  'utensils-crossed': UtensilsCrossed, pizza: Pizza, beer: Beer, wine: Wine,
  // home
  house: House, sofa: Sofa, zap: Zap, 'spray-can': SprayCan, wrench: Wrench,
  'paint-roller': PaintRoller, 'building-2': Building2, smartphone: Smartphone,
  // getting around
  car: Car, fuel: Fuel, 'tram-front': TramFront, bus: Bus, train: Train, bike: Bike, plane: Plane,
  'baggage-claim': BaggageClaim, truck: Truck,
  // health and body
  stethoscope: Stethoscope, pill: Pill, syringe: Syringe, dumbbell: Dumbbell, bath: Bath,
  scissors: Scissors, sparkles: Sparkles, heart: Heart,
  // things and fun
  shirt: Shirt, backpack: Backpack, laptop: Laptop, cpu: Cpu, 'monitor-play': MonitorPlay, tv: Tv,
  headphones: Headphones, music: Music, film: Film, camera: Camera, ticket: Ticket,
  'book-open': BookOpen, 'gamepad-2': Gamepad2, gift: Gift, 'flower-2': Flower2, package: Package,
  // people
  users: Users, baby: Baby, dog: Dog, cat: Cat, 'graduation-cap': GraduationCap,
  // saving and investing
  'piggy-bank': PiggyBank, vault: Vault, 'life-buoy': LifeBuoy, 'trending-up': TrendingUp,
  bitcoin: Bitcoin, 'chart-pie': ChartPie, hourglass: Hourglass,
  // admin
  receipt: Receipt, 'shield-check': ShieldCheck, 'arrow-left-right': ArrowLeftRight, flag: Flag,
  ellipsis: Ellipsis, circle: Circle,
};

/**
 * Words in a category name -> icon, first match wins, for categories without a stored icon
 * (user-created or renamed ones). English and Czech, matched against the name without accents.
 */
const KEYWORDS: [RegExp, string][] = [
  [/grocer|potravin|supermarket|nakup/, 'shopping-cart'],
  [/cafe|coffee|kav/, 'coffee'],
  [/restaur|food|jidl|obed|dining|lunch|dinner/, 'utensils-crossed'],
  [/bar\b|beer|pivo|alcohol|alkohol|drink/, 'beer'],
  [/rent|housing|najem|bydleni|mortgage|hypot/, 'house'],
  [/utilit|energ|electric|elektr|gas\b|plyn|water|voda/, 'zap'],
  [/internet|mobile|phone|telefon|mobil/, 'smartphone'],
  [/household|domacnost|cleaning|uklid/, 'spray-can'],
  [/repair|oprav|maintenance|udrzba/, 'wrench'],
  [/furnit|nabytek/, 'sofa'],
  [/fuel|benzin|nafta|petrol/, 'fuel'],
  [/car\b|auto|parking|parkovani/, 'car'],
  [/public transport|mhd|tram|metro|transit/, 'tram-front'],
  [/train|vlak|rail/, 'train'],
  [/transport|bus|doprava/, 'bus'],
  [/travel|holiday|vacation|dovolen|cestov|trip/, 'plane'],
  [/bike|kolo|cycl/, 'bike'],
  [/health|doctor|lekar|zdravi|medical/, 'stethoscope'],
  [/pharm|lekarn|medic|\bleky?\b|supplement|vitamin/, 'pill'],
  [/sport|gym|fitness|posilov/, 'dumbbell'],
  [/wellness|spa|sauna|massage|masaz/, 'bath'],
  [/beauty|hair|kadern|cosmet|kosmet|personal care/, 'scissors'],
  [/cloth|obleceni|fashion|shoes|boty/, 'shirt'],
  [/subscri|predplat|stream|netflix|spotify|media/, 'monitor-play'],
  [/tech|electronic|elektronik|gadget|computer|pocitac/, 'laptop'],
  [/software|\bapps?\b|cloud/, 'cpu'],
  [/game|hry|gaming/, 'gamepad-2'],
  [/book|knih/, 'book-open'],
  [/music|hudb|concert|koncert/, 'music'],
  [/cinema|kino|movie|film/, 'film'],
  [/culture|kultur|theat|divadl|museum|muze|event|ticket|vstupen/, 'ticket'],
  [/gift|dar\b|darky|present/, 'gift'],
  [/entertain|zabav|fun\b|hobby|konicek/, 'ticket'],
  [/shop|obchod|amazon|eshop/, 'shopping-bag'],
  [/friend|pratel|social|party/, 'users'],
  [/kid|child|deti|dite|baby|school|skol/, 'baby'],
  [/\bpets?\b|dog|\bpes\b|\bpsa\b|\bcat\b|kocka|\bvet\b/, 'dog'],
  [/educat|course|kurz|vzdelav|study|studi|universit/, 'graduation-cap'],
  [/insur|pojist/, 'shield-check'],
  [/fee|poplat|bank charge|tax|\bdan/, 'receipt'],
  [/salary|paycheck|wage|vyplat|mzda|plat\b/, 'briefcase'],
  [/freelanc|business|podnik|invoice|faktur|side project|project/, 'handshake'],
  [/dividend|interest|urok/, 'percent'],
  [/refund|vratk/, 'landmark'],
  [/family|rodin|parents|rodic/, 'hand-heart'],
  [/sell|sold|prodej|bazar/, 'tag'],
  [/stipend|scholar|stipend/, 'award'],
  [/crypto|krypto|bitcoin/, 'bitcoin'],
  [/retire|duchod|pension|penz/, 'hourglass'],
  [/emergency|rezerv|nouzov/, 'life-buoy'],
  [/invest|etf|stock|akci|portfol/, 'trending-up'],
  [/saving|sporen|spori/, 'piggy-bank'],
  [/transfer|prevod|exclude/, 'arrow-left-right'],
  [/starting balance|pocatecni/, 'flag'],
  [/income|prijem/, 'arrow-down-left'],
  [/other|ostatni|misc|jine/, 'ellipsis'],
];

const TYPE_FALLBACK: Record<string, string> = {
  income: 'arrow-down-left',
  saving: 'piggy-bank',
  investment: 'trending-up',
  exclude: 'arrow-left-right',
};

const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** The icon name a category shows: its stored one if known, else one guessed from its name. */
export function categoryIconName(category: { category_name?: string | null; icon?: string | null; type?: string | null }): string {
  if (category.icon && CATEGORY_ICONS[category.icon]) return category.icon;
  const name = plain(category.category_name ?? '');
  for (const [pattern, icon] of KEYWORDS) {
    if (pattern.test(name)) return icon;
  }
  return TYPE_FALLBACK[category.type ?? ''] ?? 'circle';
}
