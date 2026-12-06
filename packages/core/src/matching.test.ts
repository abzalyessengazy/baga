import { describe, expect, it } from "vitest";
import { bestCandidate, esimOnly, kaspiColour, looseCandidates, mismatch, storeIndex, storeTokens, titleMemory, titleTokens, twoOfTheSame, isGiftListing } from "./matching";

// Real pairs from the 7 Nov 2026 Technodom test requests (Kaspi title, Technodom address, Technodom title).
const same = (kaspi: string, slug: string, title?: string) => expect(mismatch(kaspi, storeTokens(slug, title))).toBeNull();
const differ = (kaspi: string, slug: string, title?: string) => expect(mismatch(kaspi, storeTokens(slug, title))).not.toBeNull();

describe("exact product matching (DECISIONS 2026-11-07)", () => {
  it("accepts the same model, memory and colour", () => {
    same("Монитор 24\" Samsung LS24F330EAIXCI черный", "monitor-24-samsung-ls24f330eaixci-1920x1080-169-va-100gc-hdmidp-black-295610");
    same("Смартфон Samsung Galaxy A26 8 ГБ/256 ГБ белый + подарок", "smartfon-gsm-samsung-galaxy-a26-8-256-6-7-50-white-sm-a266bzwhskz-289291",
      "Смартфон Samsung Galaxy A26 8/256GB White");
    same("Смартфон Apple iPhone 18 Pro Max 12 ГБ/256 ГБ бордовый + подарок", "smartfon-gsm-apple-iphone-18-pro-max-12-256gb-6-9-48-burgundy-302623");
    same("Наушники REDMI Buds 6 Play черный", "naushniki-xiaomi-redmi-buds-6-play-black-284053");
    same("Холодильник BEKO B5RCNO373W белый", "holodilnik-beko-b5rcno373w-296478", "Холодильник Beko B5RCNO373W"); // no colour on the store side
    same("Игровая приставка Nintendo Switch 2 + Mario Kart World", "igrovaya-konsol-nintendo-switch-2-bundled-game-mario-kart-world-300181");
  });
  it("rejects another colour (the Liberty 5 that started it all), also when the store writes it in Russian", () => {
    differ("Наушники Soundcore Liberty 5 синий", "naushniki-besprovodnye-soundcore-liberty-5-a3957-white-298516");
    expect(mismatch("Dyson Airstrait HT01 + кейс и коврик фен-выпрямитель оранжевый",
      storeTokens("vypryamitel-dyson-airstrait-ht01-rozovaya-keramika-301000", "Выпрямитель Dyson Airstrait HT01 розовая керамика"),
      "Выпрямитель Dyson Airstrait HT01 розовая керамика")).not.toBeNull();
    expect(mismatch("Наушники Samsung Galaxy Buds3 белый", storeTokens("naushniki-samsung-galaxy-buds3-9", "Наушники Samsung Galaxy Buds3 серые"),
      "Наушники Samsung Galaxy Buds3 серые")).toBe("colour differs");
  });
  it("leaves a named colourway to the owner", () => {
    expect(mismatch("Dyson Airstrait HT01 с ковриком фен-выпрямитель черный", storeTokens("vypryamitel-dyson-airstrait-ht01-nikelmed-281623",
      "Выпрямитель для волос Dyson Airstrait HT01 никель/медь"), "Выпрямитель для волос Dyson Airstrait HT01 никель/медь")).toBe("colourway unclear");
  });
  it("ignores a Latin letter hidden in a Russian word", () => {
    expect(mismatch("Робот-пылесос DREAME L50 Ultra белый", storeTokens("robot-pylecos-dreame-l50-ultra-298513", "Робот-пылеcос Dreame L50 Ultra"),
      "Робот-пылеcос Dreame L50 Ultra")).toBeNull();
  });
  it("rejects a bigger or newer variant", () => {
    differ("Смартфон Apple iPhone 17 Pro 256Gb темно-синий + подарок", "smartfon-gsm-apple-iphone-17-pro-max-12-256gb-6-9-48-deep-blue-293878");
    differ("Наушники Razer Blackshark V2 X белый", "igrovaya-garnitura-besprovodnaya-razer-blackshark-v2-pro-white-rz04-04530200-r3m1-275572");
    differ("Пылесос DREAME H13 Pro черный", "vertikalniy-moyuschiy-pylesos-dreame-h13-pro-plus-mix-292096");
    differ("Наушники Logitech G Pro X Lightspeed черный", "igrovaya-garnitura-logitech-g-pro-x-2-lightspeed-wireless-magenta-981-001275-275913");
    differ("Наушники Xiaomi Buds 6 белый", "naushniki-xiaomi-redmi-buds-6-play-white-284054");
    // 22 Nov 2026: a sub-brand or a cheaper line the Kaspi title does not name.
    expect(mismatch("Наушники Xiaomi Buds 6 белый", storeTokens("naushniki-vstavnye-xiaomi-redmi-buds-6-active-white-282684",
      "Наушники вставные Xiaomi Redmi, Buds 6 Active White"), "Наушники вставные Xiaomi Redmi, Buds 6 Active White")).toBe("variant redmi");
    expect(mismatch("Наушники Xiaomi Buds 6 белый", storeTokens("naushniki-xiaomi-buds-6-cloud-white",
      "Наушники Redmi Buds 6 Cloud White Buds 6 Cloud White"), "Наушники Redmi Buds 6 Cloud White Buds 6 Cloud White")).toBe("variant redmi");
    // Numbers alone are sizes and counts, not a model (22 Nov 2026).
    expect(mismatch("Заколка бант 5 см 2 шт, оранжевый", storeTokens("noutbuk-lenovo-ideapad-5-2-in-1-15agp11-1"), null)).toBe("no brand or model word");
    expect(mismatch("Аккумулятор AA 4 шт", storeTokens("batareyka-aa-4-sht-gp-extra-1"), null)).toBe("no brand or model word");
    // 23 Nov 2026 audit: store colour names, Dual Sim iPhones, two-packs, Detect.
    expect(mismatch("Смартфон Samsung Galaxy A56 5G 8 ГБ/256 ГБ фиолетовый", storeTokens("smartfon-samsung-galaxy-a56-5g-8-256gb-olive-1",
      "Смартфон Samsung Galaxy A56 5G 8/256GB Olive"), "Смартфон Samsung Galaxy A56 5G 8/256GB Olive")).toBe("colour differs");
    expect(mismatch("Смартфон Samsung Galaxy S26 12 ГБ/512 ГБ сиреневый", storeTokens("smartfon-samsung-galaxy-s26-12-512gb-black-1",
      "Смартфон Samsung Galaxy S26 12/512GB Black"), "Смартфон Samsung Galaxy S26 12/512GB Black")).toBe("colour differs");
    expect(mismatch("Смартфон Apple iPhone 15 128 Gb Dual Sim черный", storeTokens("smartfon-apple-iphone-15-6-128gb-black-mtp03-1",
      "Смартфон Apple iPhone 15 6/128GB Black (MTP03)"), "Смартфон Apple iPhone 15 6/128GB Black (MTP03)")).toBe("SIM version differs");
    expect(mismatch("Наушники HONOR x7 play белый + x7 play белый", storeTokens("naushniki-honor-choice-x7-play-white-1",
      "Наушники Honor Choice X7 Play White"), "Наушники Honor Choice X7 Play White")).toBe("two items");
    expect(twoOfTheSame("Смартфон Apple iPhone 17 Pro 256Gb темно-синий + подарок")).toBe(false);
    // 2 Dec 2026 audit: a demo unit and a set with another product are not the item.
    expect(mismatch("Смартфон Apple iPhone 16 Plus 128Gb NanoSIM+eSIM черный", storeTokens("smartfon-apple-iphone-16-plus-128gb-black-3n348zf-a-demo",
      "Смартфон Apple iPhone 16 Plus 128GB Black (3N348ZF/A) Demo"), "Смартфон Apple iPhone 16 Plus 128GB Black (3N348ZF/A) Demo")).toBe("demo unit");
    expect(mismatch("Наушники HONOR Earbuds X8 белый", storeTokens("komplekt-honor-choice-earbuds-x8-white-honor-pad-x9",
      "Комплект HONOR CHOICE Earbuds X8 white &#x2B; HONOR Pad X9 11,5\" 4/128GB Space Gray"), "Комплект HONOR CHOICE Earbuds X8 white &#x2B; HONOR Pad X9 11,5\" 4/128GB Space Gray")).toBe("bundle");
    differ("Пылесос Dyson V12 Slim Absolute серый", "pylesos-dyson-v12-sv46-detect-slim-absolute-1");
    differ("Смартфон Xiaomi Redmi 13 8 ГБ/256 ГБ черный", "smartfon-xiaomi-redmi-note-13-8-256gb-black-1");
  });
  it("reads a stuck \"+\" as the Plus variant (8 Nov owner reviews)", () => {
    expect(mismatch("Смартфон REDMI Note 14 Pro+ 5G 12 ГБ/512 ГБ голубой + подарок",
      storeTokens("smartfon-redmi-note-14-pro-5g-512gb-coral-green-1", "Смартфон Redmi Note 14 Pro 5G 512Gb Coral Green"),
      "Смартфон Redmi Note 14 Pro 5G 512Gb Coral Green")).toBe("model differs");
    expect(mismatch("Смартфон Samsung Galaxy S25 12 ГБ/256 ГБ зеленый + подарок",
      storeTokens("smartfon-samsung-galaxy-s25-12-256-6-7-50-navy-1", "Смартфон Samsung Galaxy S25+ 12/256/6.7/50, RDU Navy (SM-S936BDB2SKZ)"),
      "Смартфон Samsung Galaxy S25+ 12/256/6.7/50, RDU Navy (SM-S936BDB2SKZ)")).toBe("variant plus");
    // "+ подарок" and "Straight+Wavy" are not a variant.
    expect(titleTokens("Смартфон Apple iPhone 17 8 ГБ/256 ГБ черный + подарок")).not.toContain("plus");
    expect(storeTokens("x-1", "Стайлер Dyson Airwrap Straight+Wavy HS09")).not.toContain("plus");
  });
  it("rejects other memory, trusting the store's title over its address", () => {
    differ("Смартфон Samsung Galaxy A26 8 ГБ/128 ГБ черный", "smartfon-gsm-samsung-galaxy-a26-8-128-6-7-50-black-sm-a266bzkdskz-289288",
      "Смартфон Samsung Galaxy A26 6/128GB Black");
    differ("Смартфон Apple iPhone 15 256Gb черный + подарок", "smartfon-apple-iphone-15-128gb-black-mtp03-274372");
  });
  it("rejects a title without a model number (a case is not a phone)", () => {
    differ("Apple iPhone прозрачный", "smartfon-apple-iphone-16-128gb-teal-284607");
  });
  it("tells two-colour titles apart", () => {
    expect(kaspiColour("Пылесос Dyson V12 Detect Slim Absolute фиолетовый, серебристый"))
      .not.toBe(kaspiColour("Пылесос Dyson V12 Detect Slim Absolute SV46 желтый, серебристый"));
    expect(kaspiColour("Чайник Kitfort КТ-641")).toBeNull();
  });
  it("reads memory from Kaspi titles", () => {
    expect(titleMemory("Смартфон Samsung Galaxy A07S 4 ГБ/64 ГБ черный")).toEqual({ ram: 4, storage: 64 });
    expect(titleMemory("Смартфон Apple iPhone 17 Pro Max 2Tb темно-синий")).toEqual({ ram: null, storage: 2048 });
    expect(titleMemory("Чайник Kitfort КТ-641")).toEqual({ ram: null, storage: null });
  });
  it("ranks loose candidates, strict-compatible ones first", () => {
    const idx = storeIndex([
      "smartfon-samsung-galaxy-s26-12256gb6350-belyj-sm-s942bzwcskz-297245",
      "smartfon-samsung-galaxy-s26-12512gb6350-sirenevyj-sm-s942blvdskz-297250",
      "televizor-samsung-65-ue65m70hauxce-mini-led-300563",
    ]);
    expect(looseCandidates("Телевизор Samsung UE65M70HAUXCE 165 см черный", idx)[0]).toBe("televizor-samsung-65-ue65m70hauxce-mini-led-300563");
    expect(looseCandidates("Смартфон Samsung Galaxy S26 12 ГБ/512 ГБ сиреневый", idx)).toContain("smartfon-samsung-galaxy-s26-12512gb6350-sirenevyj-sm-s942blvdskz-297250");
    expect(looseCandidates("Apple iPhone прозрачный", idx)).toEqual([]);
  });
  it("finds the closest address offline", () => {
    const idx = storeIndex([
      "naushniki-vstavnye-huawei-freebuds-pro-5-white-55038661-299004",
      "naushniki-vstavnye-huawei-freebuds-pro-5-grey-55038660-299005",
      "naushniki-vstavnye-huawei-freebuds-7i-white-55038457-296504",
    ]);
    expect(bestCandidate("Наушники Huawei FreeBuds Pro 5 темно-серый", idx)).toBe("naushniki-vstavnye-huawei-freebuds-pro-5-grey-55038660-299005");
    expect(bestCandidate("Наушники Huawei FreeBuds Pro 5 белый", idx)).toBe("naushniki-vstavnye-huawei-freebuds-pro-5-white-55038661-299004");
    expect(bestCandidate("Наушники Huawei FreeBuds 6 белый", idx)).toBeNull();
    // Only a white one exists: none for the exact rules, the white one as «похожий товар».
    const one = storeIndex(["naushniki-besprovodnye-soundcore-liberty-5-a3957-white-298516"]);
    expect(bestCandidate("Наушники Soundcore Liberty 5 синий", one)).toBeNull();
    expect(bestCandidate("Наушники Soundcore Liberty 5 синий", one, true)).toBe("naushniki-besprovodnye-soundcore-liberty-5-a3957-white-298516");
  });
});

describe("SIM kind (15 Nov 2026: no iPhone matched Sulpak)", () => {
  const sulpak = storeTokens("smartfoniy-apple-iphone-17-pro-max-256gb-cosmic-orange-mfyn4hxa", "Смартфон Apple iPhone 17 Pro Max 12/256GB Cosmic Orange");
  it("NanoSIM+eSIM matches an item that names no SIM", () => {
    expect(titleTokens("Смартфон Apple iPhone 17 Pro Max 256Gb NanoSIM+eSIM оранжевый")).toEqual(["apple", "iphone", "17", "pro", "max"]);
    expect(mismatch("Смартфон Apple iPhone 17 Pro Max 256Gb NanoSIM+eSIM оранжевый", sulpak, "Смартфон Apple iPhone 17 Pro Max 12/256GB Cosmic Orange")).toBeNull();
  });
  it("an eSIM-only phone never does", () => {
    expect(esimOnly("Смартфон Apple iPhone 17 Pro Max 256Gb dual eSIM оранжевый")).toBe(true);
    expect(esimOnly("Смартфон Apple iPhone 17 Pro Max 256Gb NanoSIM+eSIM оранжевый")).toBe(false);
    expect(esimOnly("Смартфон Samsung Galaxy A17 Dual Sim 128Gb черный")).toBe(false);
    expect(mismatch("Смартфон Apple iPhone 17 Pro Max 256Gb dual eSIM оранжевый", sulpak, "Смартфон Apple iPhone 17 Pro Max 12/256GB Cosmic Orange")).toBe("esim only");
  });
  it("a word that only ends in -sim stays", () => {
    expect(titleTokens("Кофемашина Nespresso Lattissima One EN510")).toContain("lattissima");
  });
});

describe("Apple colour names", () => {
  it("an untranslated colour is never «no colour»", () => {
    const g = storeTokens("smartfoniy-apple-iphone-18-pro-max-256gb-glacier-x1", "Смартфон Apple iPhone 18 Pro Max 12/256GB Glacier");
    expect(mismatch("Смартфон Apple iPhone 18 Pro Max 256Gb NanoSIM+eSIM черный", g, "Смартфон Apple iPhone 18 Pro Max 12/256GB Glacier")).toBe("colour differs");
  });
  it("Sage is green, Mist Blue light blue", () => {
    const s = storeTokens("smartfoniy-apple-iphone-17-256gb-sage-x2", "Смартфон Apple iPhone 17 8/256GB Sage");
    expect(mismatch("Смартфон Apple iPhone 17 256Gb NanoSIM+eSIM зеленый", s, "Смартфон Apple iPhone 17 8/256GB Sage")).toBeNull();
    const m = storeTokens("smartfoniy-apple-iphone-17-256gb-mist-blue-x3", "Смартфон Apple iPhone 17 8/256GB Mist Blue");
    expect(mismatch("Смартфон Apple iPhone 17 256Gb NanoSIM+eSIM голубой", m, "Смартфон Apple iPhone 17 8/256GB Mist Blue")).toBeNull();
  });
});

describe("gift listings", () => {
  it("knows a Kaspi listing sold with a gift", () => {
    expect(isGiftListing("Смартфон Apple iPhone Air 256Gb белый + подарок")).toBe(true);
    expect(isGiftListing("Смартфон Samsung Galaxy A17 +Подарок")).toBe(true);
    expect(isGiftListing("Смартфон Apple iPhone 17 Pro Max 256Gb NanoSIM+eSIM серебристый")).toBe(false);
    expect(isGiftListing("Dyson Airwrap Complete Long HS05 + 2 расчески и чехол")).toBe(false);
  });
});
