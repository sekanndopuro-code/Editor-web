import { describe, expect, it } from 'vitest';
import {
  SETTING_ITEM_BY_ID,
  getVisibleSettingItems,
  isSettingModified,
  matchesSettingQuery,
} from '../../components/SettingCatalog';
import { EditorState } from '../EditorState';

describe('Settings UI catalog & state (Phase 2)', () => {
  it('toggles pinnedSettingIDs cleanly without duplicates', () => {
    const st = new EditorState();
    expect(st.pinnedSettingIDs).toEqual([]);
    st.toggleSettingPin('addSegPromoteHead');
    expect(st.isSettingPinned('addSegPromoteHead')).toBe(true);
    expect(st.pinnedSettingIDs).toEqual(['addSegPromoteHead']);

    st.toggleSettingPin('musicVolume');
    expect(st.pinnedSettingIDs).toEqual(['addSegPromoteHead', 'musicVolume']);

    st.toggleSettingPin('addSegPromoteHead');
    expect(st.isSettingPinned('addSegPromoteHead')).toBe(false);
    expect(st.pinnedSettingIDs).toEqual(['musicVolume']);
  });

  it('matches multi-token case-insensitive queries across title, note, and keywords', () => {
    const item = SETTING_ITEM_BY_ID.addSegPromoteHead;
    expect(matchesSettingQuery(item, 'SEG 繰り上げ')).toBe(true);
    expect(matchesSettingQuery(item, 'add segment')).toBe(true);
    expect(matchesSettingQuery(item, 'seg 波形')).toBe(false);
  });

  it('filters visible items by tab, pinned order, availability, and search query', () => {
    const allAvail = () => true;
    const noBg = (id: string) => id !== 'bgDim';

    const viewNoBg = getVisibleSettingItems('view', '', [], noBg);
    expect(viewNoBg.some((i) => i.id === 'bgDim')).toBe(false);
    expect(viewNoBg.some((i) => i.id === 'renderDprCap')).toBe(true);

    const pinned = getVisibleSettingItems('pinned', '', ['musicVolume', 'bgDim', 'unknown_id'], noBg);
    expect(pinned.map((i) => i.id)).toEqual(['musicVolume']);

    const search = getVisibleSettingItems('audio', 'スナップ', [], allAvail);
    expect(search.some((i) => i.id === 'snapViewToLFB')).toBe(true);
    expect(search.some((i) => i.id === 'resnapExistingNotes')).toBe(true);
  });

  it('detects modified settings relative to defaults', () => {
    const st = new EditorState();
    expect(isSettingModified('addSegPromoteHead', st)).toBe(false);
    st.addSegPromoteHead = true;
    expect(isSettingModified('addSegPromoteHead', st)).toBe(true);

    expect(isSettingModified('musicVolume', st)).toBe(false);
    st.musicVolume = 0.5;
    expect(isSettingModified('musicVolume', st)).toBe(true);
  });
});
