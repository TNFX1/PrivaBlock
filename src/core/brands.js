// Brands the fake-site warning protects (src/core/lookalike.js).
// The real sites. Only the first label counts: a brand's own site on any ending (google.de) is never flagged.
export const BRANDS = [
  // Turkish state, banks, payments, telecoms
  "turkiye", "edevlet", "garantibbva", "isbank", "akbank", "yapikredi", "ziraatbank", "halkbank", "vakifbank", "denizbank",
  "finansbank", "kuveytturk", "albaraka", "sekerbank", "odeabank", "ingbank", "anadolubank", "fibabanka", "enpara",
  "papara", "ininal", "iyzico", "param", "tosla", "turkcell", "vodafone", "turktelekom",
  // Turkish shops, travel, delivery
  "trendyol", "hepsiburada", "sahibinden", "ciceksepeti", "yemeksepeti", "getir", "migros", "teknosa", "mediamarkt",
  "vatanbilgisayar", "lcwaikiki", "boyner", "turkishairlines", "flypgs", "biletix", "obilet", "enuygun",
  "yurticikargo", "araskargo", "mngkargo", "suratkargo",
  // global accounts, shops, payments
  "paypal", "apple", "icloud", "google", "gmail", "youtube", "microsoft", "outlook", "office", "live", "amazon", "netflix",
  "facebook", "instagram", "whatsapp", "telegram", "tiktok", "twitter", "linkedin", "yahoo", "dropbox", "adobe", "docusign",
  "github", "spotify", "binance", "coinbase", "btcturk", "paribu", "bybit", "kraken", "metamask", "trustwallet", "ledger",
  // games
  "steampowered", "steamcommunity", "discord", "epicgames", "roblox", "riotgames", "ubisoft", "rockstargames",
  "playstation", "xbox", "nintendo",
];
// Ordinary words too: never matched inside a hyphenated name or by one typo (yeni-turkiye.org, param-hesap.com).
export const WORDS = new Set(["turkiye", "param", "tosla", "getir", "office", "outlook", "live", "ledger", "kraken", "apple", "boyner"]);

// How each brand is written, for the warning page (the rest: first letter capitalised).
const NAMES = { turkiye: "e-Devlet", edevlet: "e-Devlet", garantibbva: "Garanti BBVA", isbank: "İş Bankası", yapikredi: "Yapı Kredi",
  ziraatbank: "Ziraat Bankası", vakifbank: "VakıfBank", denizbank: "DenizBank", finansbank: "QNB Finansbank", kuveytturk: "Kuveyt Türk",
  sekerbank: "Şekerbank", ingbank: "ING", fibabanka: "Fibabanka", iyzico: "iyzico", turktelekom: "Türk Telekom",
  sahibinden: "sahibinden.com", ciceksepeti: "Çiçeksepeti", mediamarkt: "MediaMarkt", vatanbilgisayar: "Vatan Bilgisayar",
  lcwaikiki: "LC Waikiki", turkishairlines: "Türk Hava Yolları", flypgs: "Pegasus", enuygun: "ENUYGUN", obilet: "obilet",
  yurticikargo: "Yurtiçi Kargo", araskargo: "Aras Kargo", mngkargo: "MNG Kargo", suratkargo: "Sürat Kargo",
  paypal: "PayPal", icloud: "iCloud", youtube: "YouTube", live: "Microsoft", office: "Microsoft Office", whatsapp: "WhatsApp",
  tiktok: "TikTok", twitter: "X (Twitter)", linkedin: "LinkedIn", docusign: "DocuSign", github: "GitHub", btcturk: "BtcTurk",
  metamask: "MetaMask", trustwallet: "Trust Wallet", steampowered: "Steam", steamcommunity: "Steam", epicgames: "Epic Games",
  riotgames: "Riot Games", rockstargames: "Rockstar Games", playstation: "PlayStation" };

/** "PayPal" for "paypal"; an unknown id comes back as it is. */
export const brandName = (id) => (BRANDS.includes(id) ? NAMES[id] || id[0].toUpperCase() + id.slice(1) : String(id || ""));
