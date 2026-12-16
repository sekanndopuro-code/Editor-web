import { DEFAULT_NOTE_SOUND } from '../audio/KeySound';
import { NoteHeightConstants } from '../state/EditorConstants';
import type { EditorState } from '../state/EditorState';

export type SettingTab = 'pinned' | 'audio' | 'edit' | 'view' | 'visual' | 'ui';

export interface SettingTabMeta {
  readonly id: SettingTab;
  readonly shortTitle: string;
  readonly isCategory: boolean;
}

export const SETTING_TABS: readonly SettingTabMeta[] = [
  { id: 'pinned', shortTitle: '★', isCategory: false },
  { id: 'audio', shortTitle: '音', isCategory: true },
  { id: 'edit', shortTitle: '編集', isCategory: true },
  { id: 'view', shortTitle: '表示', isCategory: true },
  { id: 'visual', shortTitle: '波形', isCategory: true },
  { id: 'ui', shortTitle: 'UI', isCategory: true },
] as const;

export type SettingItemID =
  // 音 (Audio)
  | 'musicVolume'
  | 'noteVolume'
  | 'noteSound'
  | 'sharpStretch'
  // 編集 (Edit)
  | 'allowUnorderedSeg'
  | 'allowSegVerticalMove'
  | 'addSegPromoteHead'
  | 'gridCenterAlign'
  | 'resnapExistingNotes'
  | 'copyKeepsRangeOffset'
  | 'allowNoteOverflow'
  | 'holdDeselectSec'
  | 'twoFingerUndoRedo'
  // 表示 (View)
  | 'snapViewToLFB'
  | 'clampToSongLength'
  | 'bgDim'
  | 'touchEffect'
  | 'renderDprCap'
  // 波形 (Visual)
  | 'waveform'
  | 'spectrogram'
  // UI
  | 'smallTextScale'
  | 'menuScale'
  | 'noteHeightScale'
  | 'uiAdjust'
  | 'advPanelWidth'
  | 'clipNotesToTrack'
  | 'overflowTools'
  | 'storageManager';

export interface SettingItemMeta {
  readonly id: SettingItemID;
  readonly category: Exclude<SettingTab, 'pinned'>;
  readonly title: string;
  readonly noteText?: string;
  readonly searchKeywords: readonly string[];
}

export const SETTING_DEFAULTS = {
  musicVolume: 1.0,
  noteVolume: 0.8,
  noteSound: DEFAULT_NOTE_SOUND,
  bgDim: 0.7,
  holdDeselectSec: 2.0,
  touchEffect: false,
  renderDprCap: 2.0,
  showWaveform: false,
  waveformOpacity: 0.36,
  waveformContrast: 1.0,
  showSpectrogram: false,
  spectrogramMode: 'standard',
  spectrogramChannel: 'mid',
  spectrogramSuppressFlutter: false,
  spectrogramOpacity: 0.90,
  spectrogramContrast: 1.0,
  melodyStrength: 0.70,
  melodyThreshold: 0.15,
  edgeStrength: 0.85,
  edgeThreshold: 0.22,
  smallTextScale: 1.5,
  noteHeightScale: NoteHeightConstants.min,
  menuScale: 1.0,
  advPanelWidth: 196,
  clipNotesToTrack: false,
  sharpStretch: false,
  allowUnorderedSeg: false,
  gridCenterAlign: true,
  allowNoteOverflow: false,
  allowSegVerticalMove: false,
  addSegPromoteHead: false,
  snapViewToLFB: true,
  clampChartRange: true,
  touchUndoRedo: false,
  resnapExistingNotes: false,
  copyKeepsRangeOffset: false,
} as const;

export const SETTING_ITEMS: readonly SettingItemMeta[] = [
  // 音 (Audio)
  {
    id: 'musicVolume',
    category: 'audio',
    title: '曲の音量',
    searchKeywords: ['音量', 'bgm', 'music', 'volume', '音'],
  },
  {
    id: 'noteVolume',
    category: 'audio',
    title: 'ノーツサウンド音量',
    searchKeywords: ['ノーツ', '効果音', 'se', 'hit', '音量', 'keysound'],
  },
  {
    id: 'noteSound',
    category: 'audio',
    title: 'ノーツサウンドの種類',
    noteText:
      'ノーツサウンドは、再生中にノーツが再生ラインに触れる瞬間と、テストプレイで叩いた瞬間に鳴ります。0% で消せます。',
    searchKeywords: ['ノーツ', '音色', 'click', 'tick', 'wood', 'soft', '効果音'],
  },
  {
    id: 'sharpStretch',
    category: 'audio',
    title: '音の立ち上がりをはっきり',
    noteText:
      '伸ばした音の、ドラムなどの出だしのにじみが約半分になります (0.1倍で前46ms・後74ms → 前26ms・後36ms)。そのかわり 60Hz付近の低音が少しゆらぎます。次の再生から変わります。',
    searchKeywords: ['立ち上がり', 'ドラム', '伸ばす', '窓', 'stretch', '再生速度'],
  },

  // 編集 (Edit)
  {
    id: 'allowUnorderedSeg',
    category: 'edit',
    title: '時系列外の seg 配置を許可',
    noteText:
      'オフのとき (初期値): 直前に置いた seg (終点) より前の時間には、seg を置けません。Slide ツールでは、そこをタップすると「完」と同じく配置を終えます。Slide modify では、そこをタップすると選択が外れます。seg を縦にドラッグしても、前後の seg の時間を越えません。オンにすると、時間を行ったり来たりする seg や、始点より前 (beat がマイナス) の seg も置けます。',
    searchKeywords: ['seg', 'スライド', 'slide', '時系列', 'マイナス', 'beat'],
  },
  {
    id: 'allowSegVerticalMove',
    category: 'edit',
    title: 'Slide modify で seg の縦移動を許可',
    noteText:
      'オフのとき (初期値): Slide modify / Add segment で seg を動かしても、横 (x) にだけ動きます。時間 (拍) は変わりません。オンにすると、縦にも動かせます (1/n 拍に吸着)。',
    searchKeywords: ['seg', 'スライド', 'slide', 'modify', '縦', '移動'],
  },
  {
    id: 'addSegPromoteHead',
    category: 'edit',
    title: 'Add segment で始点より前を始点に繰り上げ',
    noteText:
      'オフのとき (初期値): Add segment で始点より前の空きスペースをタップすると選択を外します (別スライドならそちらを選択)。オンにすると、始点より前の空きスペースをタップした位置を新しい始点に繰り上げ、元の始点と既存 seg の相対位置を自動でずらします。',
    searchKeywords: ['seg', 'segment', 'add', 'スライド', 'slide', '中継点', '始点', '繰り上げ'],
  },
  {
    id: 'gridCenterAlign',
    category: 'edit',
    title: 'Grid align 時にノーツ中心を吸着',
    noteText:
      'オンのとき (初期値): ノーツを動かすと、動かした先でいちばん近いグリッド線に中心が吸着します。置いたときと同じ座標になるので、グリッドに乗っていないノーツを動かして、置いたノーツに重ねても中心が必ずそろいます。スライドは始点と各 seg の中心がそれぞれ吸着します。オフにすると、動かす前の位置から「グリッド1マスの整数倍」だけずらす固定変位になります。',
    searchKeywords: ['grid', 'グリッド', 'align', '中心', '吸着', 'スナップ'],
  },
  {
    id: 'resnapExistingNotes',
    category: 'edit',
    title: '既存ノーツを LFB に再スナップ',
    noteText:
      'オフのとき (初期値): すでに置いてあるノーツを上下にドラッグしても、今の位置から 1/n 拍ずつずれるだけで、元のズレはそのまま保たれます。オンにすると、ドラッグしたノーツを最寄りの 1/n 拍の線へピタッと合わせます。',
    searchKeywords: ['スナップ', 'lfb', '再スナップ', 'ズレ', '移動'],
  },
  {
    id: 'copyKeepsRangeOffset',
    category: 'edit',
    title: 'Time range コピペで始点ズレを保存',
    noteText:
      'オフのとき (初期値): Copy したノーツ群のうち先頭のノーツが、Paste 時の現在位置にちょうど揃うように貼り付きます。オンにすると、Time range で選んだ開始拍から先頭ノーツまでの余白も含めてそのまま貼り付きます。',
    searchKeywords: ['time range', 'コピペ', 'copy', 'paste', '始点', 'ズレ', '同時押し'],
  },
  {
    id: 'allowNoteOverflow',
    category: 'edit',
    title: 'レーン外へのノーツはみ出しを許可',
    noteText:
      'オフのとき (初期値): ノーツを置いたり動かしたりしても、レーンの端 (x: 0〜255) より外には出ません。オンにすると、枠の外にもノーツやスライドの点を置いたり動かしたりできます。',
    searchKeywords: ['はみ出し', 'レーン', '枠', 'overflow'],
  },
  {
    id: 'holdDeselectSec',
    category: 'edit',
    title: '長押しで選択解除',
    noteText:
      '選択中のノーツがあるときにレーンを長押しすると、選択をまとめて解除します。0.0 秒にすると長押し解除はオフになります。',
    searchKeywords: ['長押し', '選択解除', 'hold', '秒'],
  },
  {
    id: 'twoFingerUndoRedo',
    category: 'edit',
    title: '2本 / 3本指タップで Undo / Redo',
    noteText:
      'オンにすると、レーン上で2本指タップすると Undo、3本指タップすると Redo できます (ズームなどのジェスチャーとはぶつからないよう短いタップのみ反応)。',
    searchKeywords: ['undo', 'redo', 'ジェスチャー', '指', 'タップ', '戻す'],
  },

  // 表示 (View)
  {
    id: 'snapViewToLFB',
    category: 'view',
    title: '現在位置を分割線 (LFB) にスナップ',
    noteText:
      'オンのとき (初期値): シークバーやスクロールで止めた現在位置を、最寄りの分割線 (1/n 拍) にピタッと合わせます。オフにすると、拍の途中の位置にもそのまま止められます。',
    searchKeywords: ['現在位置', '分割', 'lfb', 'スナップ', 'シークバー', '再生ライン'],
  },
  {
    id: 'clampToSongLength',
    category: 'view',
    title: '曲の長さ・スクロール範囲を制限',
    noteText:
      'オンのとき (初期値): 0 拍より前や曲の終わりより先へはスクロールしません。オフにすると、曲の範囲外へも自由にスクロール・編集できます。',
    searchKeywords: ['曲の長さ', 'スクロール', '範囲', 'マイナス', '制限'],
  },
  {
    id: 'bgDim',
    category: 'view',
    title: '背景画像の暗さ',
    searchKeywords: ['背景', '画像', '暗さ', 'dim'],
  },
  {
    id: 'touchEffect',
    category: 'view',
    title: 'タッチエフェクト',
    noteText:
      'オンにすると、画面に触れた所に白い輪が広がって消え、触れている間は赤い半透明の丸が指についてきます (テストプレイと同じ見た目)。レーン・左の帯・シークバー・右のボタンなど、エディタのどこを触っても出ます。操作の邪魔はしません。',
    searchKeywords: ['タッチ', 'エフェクト', '指', '輪', '赤い丸'],
  },
  {
    id: 'renderDprCap',
    category: 'view',
    title: '描画解像度の上限',
    noteText:
      'Web版専用: キャンバス描画の解像度倍率 (DPR) の上限です。2.0倍でRetinaの高精細表示、1.0倍にすると描画負荷を抑えて軽く動かせます。',
    searchKeywords: ['解像度', 'dpr', 'retina', '画質', '軽い', 'パフォーマンス'],
  },

  // 波形 (Visual)
  {
    id: 'waveform',
    category: 'visual',
    title: '波形を表示',
    noteText: '曲の波形をレーン背景に重ねて表示します。音の強弱やリズムの頭を目視しやすくなります。',
    searchKeywords: ['波形', 'waveform', '不透明度', 'コントラスト'],
  },
  {
    id: 'spectrogram',
    category: 'visual',
    title: 'スペクトログラムを表示',
    noteText: '周波数ごとの音の強さをレーン背景に表示します。ボーカルやドラム、メロディの位置を把握しやすくなります。',
    searchKeywords: ['スペクトログラム', 'spectrogram', 'メロディ', 'ピアノ', 'エッジ', '周波数', 'ドラム', 'センター', 'サイド', 'm/s', '揺らぎ', '星屑'],
  },

  // UI
  {
    id: 'smallTextScale',
    category: 'ui',
    title: '小さい文字の大きさ',
    noteText:
      'SETTING の説明文や Adv. メニューの文字など、小さく書かれた文字の拡大率です (iPhone 表示のときだけ効きます)。100% 〜 300% まで変えられます。',
    searchKeywords: ['文字', 'サイズ', '説明文', '拡大', 'iphone'],
  },
  {
    id: 'menuScale',
    category: 'ui',
    title: 'メニューの文字の大きさ',
    noteText: '右メニューや LFB / More ポップアップの文字の拡大率です。',
    searchKeywords: ['メニュー', '文字', 'lfb', 'more', '拡大'],
  },
  {
    id: 'noteHeightScale',
    category: 'ui',
    title: 'ノーツの縦幅',
    noteText: 'タップ・ウィップノーツの見た目とタップ判定の縦幅を調整します (100% 〜 240%)。',
    searchKeywords: ['ノーツ', '縦幅', '太さ', '当たり判定', 'タップ', 'ウィップ'],
  },
  {
    id: 'uiAdjust',
    category: 'ui',
    title: 'UI調整モード',
    noteText: 'オンにすると、左の帯や右メニューの幅をドラッグで調整できます。',
    searchKeywords: ['ui', '調整', '帯', '右メニュー', '幅', 'レイアウト'],
  },
  {
    id: 'advPanelWidth',
    category: 'ui',
    title: 'プラグインメニューの幅',
    noteText: 'Adv. (λ) を開いたときのメニューの幅です。広げるぶん、レーンは細くなります。',
    searchKeywords: ['プラグイン', 'adv', 'λ', '幅'],
  },
  {
    id: 'clipNotesToTrack',
    category: 'ui',
    title: 'ノーツをレーン枠で切り取る (表示のみ)',
    noteText:
      'オンにすると、レーンの枠 (x: 0〜255) からはみ出して描かれるノーツを、枠の端で切って描きます。譜面データは変わりません。はみ出しが譜面データ側の問題かどうかを切り分けるための確認用です。',
    searchKeywords: ['切り取り', 'クリップ', 'レーン', 'はみ出し', '表示'],
  },
  {
    id: 'overflowTools',
    category: 'ui',
    title: 'はみ出しノーツの確認・修正',
    noteText:
      '描画は譜面データに忠実なので、データの端が x: 0〜255 の外にあるノーツは、そのまま外へ描かれます (外部ツールで作られた譜面や、プラグインが置いたノーツに多い)。「枠に収める」は、幅は変えずに中心を内側へ寄せて収めます。Undo で戻せます。',
    searchKeywords: ['はみ出し', '数える', '枠に収める', '修正', 'overflow'],
  },
  {
    id: 'storageManager',
    category: 'ui',
    title: '保存データの管理',
    noteText: 'ブラウザ内に保存されている譜面・音源・画像データの一覧を確認したり、個別に削除できます。',
    searchKeywords: ['保存', 'ストレージ', 'データ', '削除', 'キャッシュ', 'storage'],
  },
] as const;

export const SETTING_ITEM_BY_ID: Readonly<Record<SettingItemID, SettingItemMeta>> = Object.fromEntries(
  SETTING_ITEMS.map((item) => [item.id, item])
) as Record<SettingItemID, SettingItemMeta>;

export function isSettingItemID(raw: string): raw is SettingItemID {
  return Object.prototype.hasOwnProperty.call(SETTING_ITEM_BY_ID, raw);
}

export function itemsInSettingTab(tab: SettingTab): SettingItemMeta[] {
  if (tab === 'pinned') return [];
  return SETTING_ITEMS.filter((item) => item.category === tab);
}

export function matchesSettingQuery(item: SettingItemMeta, rawQuery: string): boolean {
  const tokens = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return true;
  const haystack = [item.title, item.noteText ?? '', ...item.searchKeywords].join(' ').toLowerCase();
  return tokens.every((tok) => haystack.includes(tok));
}

export function getVisibleSettingItems(
  tab: SettingTab,
  rawQuery: string,
  pinnedIDs: readonly string[],
  isAvailable: (id: SettingItemID) => boolean
): SettingItemMeta[] {
  const trimmed = rawQuery.trim();
  if (trimmed.length > 0) {
    return SETTING_ITEMS.filter((item) => isAvailable(item.id) && matchesSettingQuery(item, trimmed));
  }
  if (tab === 'pinned') {
    const out: SettingItemMeta[] = [];
    for (const raw of pinnedIDs) {
      if (isSettingItemID(raw) && isAvailable(raw)) {
        out.push(SETTING_ITEM_BY_ID[raw]);
      }
    }
    return out;
  }
  return itemsInSettingTab(tab).filter((item) => isAvailable(item.id));
}

export function isSettingModified(id: SettingItemID, state: EditorState): boolean {
  switch (id) {
    case 'musicVolume':
      return Math.abs(state.musicVolume - SETTING_DEFAULTS.musicVolume) > 0.005;
    case 'noteVolume':
      return Math.abs(state.noteVolume - SETTING_DEFAULTS.noteVolume) > 0.005;
    case 'noteSound':
      return state.noteSound !== SETTING_DEFAULTS.noteSound;
    case 'sharpStretch':
      return state.sharpStretch !== SETTING_DEFAULTS.sharpStretch;
    case 'allowUnorderedSeg':
      return state.allowUnorderedSeg !== SETTING_DEFAULTS.allowUnorderedSeg;
    case 'allowSegVerticalMove':
      return state.allowSegVerticalMove !== SETTING_DEFAULTS.allowSegVerticalMove;
    case 'addSegPromoteHead':
      return state.addSegPromoteHead !== SETTING_DEFAULTS.addSegPromoteHead;
    case 'gridCenterAlign':
      return state.gridCenterAlign !== SETTING_DEFAULTS.gridCenterAlign;
    case 'resnapExistingNotes':
      return state.resnapExistingNotes !== SETTING_DEFAULTS.resnapExistingNotes;
    case 'copyKeepsRangeOffset':
      return state.copyKeepsRangeOffset !== SETTING_DEFAULTS.copyKeepsRangeOffset;
    case 'allowNoteOverflow':
      return state.allowNoteOverflow !== SETTING_DEFAULTS.allowNoteOverflow;
    case 'holdDeselectSec':
      return Math.abs(state.holdDeselectSec - SETTING_DEFAULTS.holdDeselectSec) > 0.01;
    case 'twoFingerUndoRedo':
      return state.touchUndoRedo !== SETTING_DEFAULTS.touchUndoRedo;
    case 'snapViewToLFB':
      return state.snapViewToLFB !== SETTING_DEFAULTS.snapViewToLFB;
    case 'clampToSongLength':
      return state.clampChartRange !== SETTING_DEFAULTS.clampChartRange;
    case 'bgDim':
      return Math.abs(state.bgDim - SETTING_DEFAULTS.bgDim) > 0.005;
    case 'touchEffect':
      return state.touchEffect !== SETTING_DEFAULTS.touchEffect;
    case 'renderDprCap':
      return Math.abs(state.renderDprCap - SETTING_DEFAULTS.renderDprCap) > 0.01;
    case 'waveform':
      return (
        state.showWaveform !== SETTING_DEFAULTS.showWaveform ||
        Math.abs(state.waveformOpacity - SETTING_DEFAULTS.waveformOpacity) > 0.005 ||
        Math.abs(state.waveformContrast - SETTING_DEFAULTS.waveformContrast) > 0.01
      );
    case 'spectrogram':
      return (
        state.showSpectrogram !== SETTING_DEFAULTS.showSpectrogram ||
        state.spectrogramMode !== SETTING_DEFAULTS.spectrogramMode ||
        state.spectrogramChannel !== SETTING_DEFAULTS.spectrogramChannel ||
        state.spectrogramSuppressFlutter !== SETTING_DEFAULTS.spectrogramSuppressFlutter ||
        Math.abs(state.spectrogramOpacity - SETTING_DEFAULTS.spectrogramOpacity) > 0.005 ||
        Math.abs(state.spectrogramContrast - SETTING_DEFAULTS.spectrogramContrast) > 0.01 ||
        Math.abs(state.melodyStrength - SETTING_DEFAULTS.melodyStrength) > 0.01 ||
        Math.abs(state.melodyThreshold - SETTING_DEFAULTS.melodyThreshold) > 0.01 ||
        Math.abs(state.edgeStrength - SETTING_DEFAULTS.edgeStrength) > 0.01 ||
        Math.abs(state.edgeThreshold - SETTING_DEFAULTS.edgeThreshold) > 0.01
      );
    case 'smallTextScale':
      return Math.abs(state.smallTextScale - SETTING_DEFAULTS.smallTextScale) > 0.01;
    case 'menuScale':
      return Math.abs(state.menuScale - SETTING_DEFAULTS.menuScale) > 0.01;
    case 'noteHeightScale':
      return Math.abs(state.noteHeightScale - SETTING_DEFAULTS.noteHeightScale) > 0.01;
    case 'uiAdjust':
      return state.uiAdjustMode;
    case 'advPanelWidth':
      return Math.abs(state.advPanelWidth - SETTING_DEFAULTS.advPanelWidth) > 0.5;
    case 'clipNotesToTrack':
      return state.clipNotesToTrack !== SETTING_DEFAULTS.clipNotesToTrack;
    case 'overflowTools':
    case 'storageManager':
      return false;
  }
}
