import { plainCode } from './codec';

export interface LevelPack {
  name: string;
  /** Share codes, in play order. */
  levels: string[];
  /** Every level is a one-shot (and only such packs hold one-shots). */
  oneShot?: boolean;
  /** Work in progress: kept for the creator (Packs tab, Library), never shown to players. */
  draft?: boolean;
}

/** Every pack, drafts too: what the creator's Packs tab edits. */
export const ALL_PACKS: LevelPack[] = [
  {
    name: 'Sparse',
    levels: [
      'ByIdliA',
      'ByIdqiA',
      'ByIdiCA',
      'ByMlA4g',
      'ByMlAyWg',
      'ByM1STVw',
      'B0MkkMW0',
      'B0MtE8W4',
      'B0QtQNWQ',
      'B2M1I9WC',
    ],
  },
  {
    name: 'Congruent',
    levels: [
      'ByUtaCF__CKQ4i0A',
      'Byc9kTF5EZVL7l_IgA',
      'ByVM5KF9CGPQqQA',
      'ByY0RLG_4GJ8ABzcAA',
      'ByRFmaPxEwgA',
      'B0VNNBG_wKb6YFA',
      'B0c86KCf__-E01NHytgj6AA',
      'B0c8lzF5FoXTy1DsAA',
      'B0U8E5G_ww_hAIA',
      'B0Y1kjE2YCUPhAA',
      'B0Y0sTG_xVBQburggA',
      'B2Y93DF4AGQBxklg',
      'B2VMRiG9CJkdJAA',
      'B2Y1QyCH_-5UlnQGx8gA',
      'B2dMg4QmEJn05Dm9IcA',
      'B2c9kTG6BRyDnWNfwEA',
      'B2c9gKCv__ilBjUGNjI2ENg',
      'B4VFhaE9BjgMAA',
      'B4hEo6g____6uG3sskmaGwgRoMaHAA',
      'B4hEaAwrGCAgZQ_QkJC3AP3AAA',
    ],
  },
  {
    name: 'Symmetric',
    levels: [
      'B0Y93SP6B4IA',
      'B0Y9qKGhLwBAHhI',
      'B0U9ACP6gBA',
      'B0VFtSEi7yM3YA',
      'B0VN9qFvUoTaXAA',
      'B0ZF3KExT6PToA',
      'B0ZF1qEroVuh0A',
      'B0c9xiFiNkfBG4A',
      'B0VNHKGpK8iBm0g',
      'B2c95yExcr4U2A',
      'B2Y9waEitTU6oA',
      'B0ZMm8h6C6QqKC6Q',
      'B2U1lCP0FCA',
      'B2U9AiL6UIA',
      'B2VE8qE9CBiOgA',
      'B2dNEYhMb3m5fsA',
      'B2VE-TLRMkA',
      'B2hNLEhcYp-l6dYA',
      'B2dNEUha0L1fxQY',
      'B2Y9FqP6Sas',
      'B2hFG-hKf4PJ_DA',
      'B2ZMmShO4rQ1UA',
      'B4hMrIxK6oeBpqA',
      'B4hMu0xJFDXDWBA',
      'B4dEoMhfpQlSUIA',
    ],
  },
  {
    name: 'Near-Symmetric',
    levels: [
      'B0VF1yPfC6Vg',
      'B0ZMmejrwq1o',
      'B2U9ACPwlCQ',
      'B2VE8qF9BJTKgA',
      'B0U9liNfBFg',
      'B2ZF36E6EPw2AA',
      'B0VNHqO9XL4A',
      'B0VNHaPOjOeA',
      'B0VFuCE3agQr',
      'B2VN1qFqTqBGjIA',
      'B0VNKrKWqag',
      'B2VU9Cj9J-YQ',
      'B2dMoAzlzCAcwA',
      'B2Y9vqFIY0BrAA',
      'B2Y9JqNnFVA',
      'B2dNFGhfA1d1d6A',
      'B2Y9IiEdKQJQ',
      'B2ZMk-haG09NbAA',
      'B2Y9yJEwN_80AA',
      'B2dcoqxc6KGKYgtA',
    ],
  },
  {
    name: 'ABCs',
    levels: [
      'BydVI6gjexKhcACFC6A',
      'BydUsoghegMRZlQoPoA',
      'BydVG2gheEJUKLtSPQA',
      'BydVKCglegMQoVwoA9f7',
      'BydVFIQh_wDN9Az-gA',
      'BydUM4gh6AEdgCLUR5A',
      'B0dVGEwm8CBSo4ghL_av-W5A',
      'B0dUY2whkSFQAChIWvx0',
      'B0dUoKwrkAWd7AHfCavnyNqaAA',
      'B0dUYUwrq7ukA8gzW2A_2cTUwA',
      'B0dUa4gj6UKkgHlQs2A',
      'B0dUAgwjk7u7uAB5tb-msQ',
      'B0lVQkwueRkYBBzEzU1P_0tj_HM',
      'B2hVKawuWBoBIBIAMQIaGX__L-Y',
      'B2dUKowlmEEJCQqht_Q8X7A',
      'B2dUKuwnkAQQkGr-T8Zm7f8Q',
      'B2dUuyx-BApOhVCHfz_-oA',
      'B2dcKUwnkAKVAB1JC_-n8PFG',
      'B2hUoIwrqALBTCMGDul-Nf_J1A',
      'B2dUtGg3-QAJu7v9r_hPK1sfp6mp',
      'B4dUaKwjkSEhISEof-cC_9A',
      'B4hUE8wroaHYWHDy-QoVPhQeQg',
      'B4pU2Kw39lQiQiYvxAQlflmmShP_JUA',
      'B4hUEMwtoaHe5oc4mr34b56DUA',
      'B4hNBIwjoaGoASQh4-3_xRA',
      'B4dUCwwjkABZrOAB_hzDu4A',
    ],
  },
  {
    name: 'Fancy Paths',
    levels: [
      'BydNGShIb_uv0wA',
      'ByhFA-whIEha0EC3rw7zQA',
      'B2c9zbHRTyTJ8D1q5aA',
      'B4ZVGiwh__alKkMSFCgMxA',
      'B4c997Gf-0Eg9RGg4A',
    ],
  },
  {
    name: 'Spaghetti',
    levels: [
      'B2Us4UerQA',
      'B0Y1IUPyDqHEkA',
      'B2c9McN5Gg8jAA',
      'B2hEsIxn_nPTUoeYgRg',
      'B4Y9IdfWTA',
      'B2lMwNB35oG1rHcgIHGj',
      'B2pVDGwr__zEsyc0ZfiQ6rlZeBg',
      'B2hUwIwp_-tSYUxB2k3ACjWhAA',
      'B4dMqHBP44ygz2Ba',
      'B4tc8Mw7__-Sdim0pNbJB4M5ZCAgQBpZgA',
    ],
  },
  {
    name: 'One-Shot Minis',
    oneShot: true,
    levels: [
      'ByIXdFYA',
      'ByIXapbA',
      'ByInylYA',
      'ByMfyN92',
      'ByIvAzWg',
      'ByMmpcVw',
      'ByMnAUeooA',
      'ByMusNVI',
      'ByM3QyMNqiA',
      'ByQnJiJxAA',
    ],
  },
  {
    name: 'One-Shot Midis',
    oneShot: true,
    levels: [
      'ByQuxEfYMA',
      'ByQvRDN7qMJg',
      'ByUvdCMJz2g',
      'ByQ3RrKmeXE',
      'B0Q_ZTEfJZ9EUw',
      'ByUvdDJQcQ',
      'B0RHsrE_2IZIKiA',
      'ByY3oqPwTriA',
      'ByU24ENwZjAQ',
      'ByY3pKEOODiW',
      'B0RHdbEfYoknsoA',
      'ByY3mTE_mxL5SRA',
      'ByY_JaEVQXek',
      'ByY_AaOvI-SA',
      'B0Y_1LF_8TTCgKp0',
    ],
  },
  {
    name: 'Tricky One-Shots',
    oneShot: true,
    levels: [
      'B2Uva7P743di',
      'B0RPxzEf4djcsEA',
      'B0Y_zKE1YGJ7gA',
      'B0Y3piO6fmaA',
      'B0U--7GfzJgQxlEH',
      'B0Y3qCFLGCKU4A',
      'B0U3i7FfsayKLm4',
      'B2Y3mqEqlptZ',
      'B2Uva7FfEdCdBJQ',
      'B2UvU6OMw-gA',
      'B0UvWjE-shUdnIA',
      'B2Y3kjF_pMndEYUA',
      'B2U_lLGfzBnFmjCLAA',
      'B0Y_sqFZTmNRhA',
      'B2U3ezE9YRAZ43A',
      'B2Q-0jE_lUJyIXA',
      'B2Q_crFfiaaoxgw',
      'B2c_5aGRcdUCouA',
      'B2U25LEf2vMxJA',
      'B2Y_zCFZ4igAOg',
    ],
  },
  {
    name: 'Harder One-Shots',
    oneShot: true,
    levels: [
      'B0Y3AiEhKrWI',
      'B2c_6SFy3Ek_0EA',
      'B2dG-Yh88IaCthBb',
      'B2dG8Sh6HbLuAcIa',
      'B2dHCghszMRFI9iA',
      'B2lPGagrcZCMLoDCa5cBAA',
      'B2hOo-Qjn9h_Fng2JA',
      'B2hWw4QuZJO8C7Nw_0DbgA',
      'B2hPCeQv0nLgU2fCHM5IAA',
      'B2hGsIhoobTfExpA',
      'B2lPGuQ3PX8rQciA_wGwsA',
      'B2hHCMgj3CQWBkAbwkA',
      'B2hGoEhoXlRpEXPg',
      'B2lPNCQqYH_-gs5wM6-ygA',
      'B2lGwIxZJWLrZCsA',
      'B4lWuEglyKyoSHTMclUA',
      'B4hWsMgnhfhAL0AgQlgA',
      'B4ZHIjOcku2Y',
      'B4lOwIhoEzi8ftVK',
      'B4te6Kgqw1AE1HdfD9rodsA',
    ],
  },
  {
    name: 'Misc',
    draft: true,
    levels: [
      'ByQ1ZTPCu06Q',
      'Byc9MbLIuaA',
      'ByZFIiPSz3ww',
      'B0c8pLHf819zOEiEjOA',
      'B0UstzNZf2Nw',
    ],
  },
];

/** The packs players see: every pack but the drafts. */
export const PACKS: LevelPack[] = ALL_PACKS.filter((p) => !p.draft);

/** A level's place: which pack, and which level in it (both from 0). */
export interface LevelRef {
  pack: number;
  level: number;
}

/** A level's display name: its pack and its number, e.g. "Zeros and Ones 3". */
export function levelName(ref: LevelRef): string {
  return `${PACKS[ref.pack].name} ${ref.level + 1}`;
}

/** Where a puzzle code appears in the packs, if it does (whatever difficulty either code carries). */
export function findLevel(code: string): LevelRef | undefined {
  const plain = plainCode(code);
  for (let pack = 0; pack < PACKS.length; pack++) {
    const level = PACKS[pack].levels.findIndex((c) => plainCode(c) === plain);
    if (level >= 0) return { pack, level };
  }
  return undefined;
}
