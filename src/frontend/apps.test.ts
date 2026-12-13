import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import GeneratorApp from './GeneratorApp.svelte';
import DetailsApp from './DetailsApp.svelte';
import IncomingDamage from './components/IncomingDamage.svelte';
import MovesEditor from './components/MovesEditor.svelte';
import TypesEditor from './components/TypesEditor.svelte';
import TypeEffectiveness from './components/TypeEffectiveness.svelte';
import StatsEditor from './components/StatsEditor.svelte';
import SkillsEditor from './components/SkillsEditor.svelte';
import { damageBase } from './lib/moves';
import { normalizePokemon } from './lib/pokemon';

let instances: any[] = [];

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  localStorage.clear();
});

afterEach(async () => {
  for (const instance of instances) await unmount(instance);
  instances = [];
  vi.unstubAllGlobals();
  history.replaceState({}, '', '/');
});

describe('Svelte application surfaces', () => {
  it.each(['Twisted Power', 'Weird Power'])('toggles %s in the ability picker and removes existing duplicates', async (name) => {
    localStorage.setItem('selectedPokemon', JSON.stringify({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 13, spA: 9 },
      abilities: [{ name }, { name }], moves: []
    }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ name }]), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    })));
    instances.push(mount(DetailsApp, { target: document.getElementById('app')! }));
    await tick();
    const section = document.querySelector('.remove-ability-btn')!.closest('.section')!;
    Array.from(section.querySelectorAll('button')).find(button => button.textContent?.includes('Edit'))!.click();
    await vi.waitFor(() => expect(document.querySelector('.modal-move-btn')).not.toBeNull());
    const choice = document.querySelector<HTMLButtonElement>('.modal-move-btn')!;
    const power = document.querySelectorAll<HTMLInputElement>('.move-power-options input')[name === 'Twisted Power' ? 0 : 1];
    const savedAbilities = () => JSON.parse(localStorage.getItem('selectedPokemon')!).abilities;
    expect(choice.classList.contains('exists')).toBe(true);
    expect(power.checked).toBe(true);
    choice.click();
    await tick();
    expect(choice.classList.contains('exists')).toBe(false);
    expect(savedAbilities()).toEqual([]);
    expect(power.checked).toBe(false);
    choice.click();
    await tick();
    expect(choice.classList.contains('exists')).toBe(true);
    expect(savedAbilities()).toEqual([{ name, usageCount: 0 }]);
    expect(power.checked).toBe(true);
    choice.click();
    await tick();
    expect(savedAbilities()).toEqual([]);
    expect(power.checked).toBe(false);
  });

  it('keeps move power checkboxes exclusive, saves choices and reacts to ability edits', async () => {
    localStorage.setItem('selectedPokemon', JSON.stringify({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 13, spA: 9 },
      abilities: [{ name: 'Weird Power' }], moves: []
    }));
    instances.push(mount(DetailsApp, { target: document.getElementById('app')! }));
    await tick();
    const [twisted, weird] = Array.from(document.querySelectorAll<HTMLInputElement>('.move-power-options input'));
    expect(weird.checked).toBe(true);
    expect(twisted.checked).toBe(false);
    twisted.click();
    await tick();
    expect(twisted.checked).toBe(true);
    expect(weird.checked).toBe(false);
    expect(document.querySelector('.struggle-card .db-attack-bonus')?.textContent).toBe('+17');
    twisted.click();
    await tick();
    expect(twisted.checked).toBe(false);
    expect(weird.checked).toBe(false);
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).movePower).toBeNull();

    const abilitySection = document.querySelector('.remove-ability-btn')!.closest('.section')!;
    Array.from(abilitySection.querySelectorAll('button')).find(button => button.textContent === '+ Blank')!.click();
    await tick();
    const name = abilitySection.querySelector<HTMLInputElement>('.custom-ability-name-input')!;
    name.value = 'Twisted Power';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(twisted.checked).toBe(true);
    expect(weird.checked).toBe(false);
    abilitySection.querySelectorAll<HTMLButtonElement>('.remove-ability-btn')[1].click();
    await tick();
    expect(twisted.checked).toBe(false);
    expect(weird.checked).toBe(true);
    abilitySection.querySelector<HTMLButtonElement>('.remove-ability-btn')!.click();
    await tick();
    expect(weird.checked).toBe(false);
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).movePower).toBeNull();
  });

  it.each([false, true])('shows Copy Manifest only outside the extension (embedded: %s)', async (embedded) => {
    history.replaceState({}, '', '/?owlbear=true');
    if (embedded) vi.stubGlobal('parent', { postMessage: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      fandexes: [], natures: [], species: [], habitats: [], types: []
    }))));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    instances.push(mount(GeneratorApp, { target: document.getElementById('app')! }));
    await tick();
    Array.from(document.querySelectorAll('button')).find(button => button.textContent?.includes('Owlbear Rodeo'))!.click();
    await tick();
    const copy = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Copy Manifest');
    if (embedded) {
      expect(copy).toBeUndefined();
      expect(writeText).not.toHaveBeenCalled();
    } else {
      expect(copy?.type).toBe('button');
      copy!.click();
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(`${location.origin}/manifest.json`));
      await tick();
      expect(document.querySelector('.manifest-copy-row [role="status"]')?.textContent).toBe('Manifest URL copied');
      writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
      copy!.click();
      await vi.waitFor(() => expect(document.querySelector('.manifest-copy-row [role="status"]')?.textContent).toContain('Unable to copy'));
    }
  });

  it('shows the current generation stage and removes status text when finished', async () => {
    const encoder = new TextEncoder();
    let progressStream: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/generate?')) {
        return new Response(new ReadableStream<Uint8Array>({ start(controller) { progressStream = controller; } }), {
          headers: { 'Content-Type': 'application/x-ndjson' }
        });
      }
      const body = url.includes('/fandexes') ? { fandexes: [] }
        : url.includes('/natures') ? { natures: [] }
        : url.includes('/list') ? { species: [] }
        : url.includes('/habitats') ? { habitats: [] } : { types: [] };
      return new Response(JSON.stringify(body));
    }));
    instances.push(mount(GeneratorApp, { target: document.getElementById('app')! }));
    await tick();
    document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await tick();
    progressStream!.enqueue(encoder.encode('{"stage":"Selecting species and form…"}\n'));
    await vi.waitFor(() => expect(document.querySelector('.generation-status')?.textContent).toBe('Selecting species and form…'));
    progressStream!.enqueue(encoder.encode('{"stage":"Selecting abilities…"}\n'));
    await vi.waitFor(() => expect(document.querySelector('.generation-status')?.textContent).toBe('Selecting abilities…'));
    progressStream!.enqueue(encoder.encode('{"pokemon":{"id":25,"name":"Pikachu","level":10,"stats":{"HP":5}}}\n'));
    progressStream!.close();
    await vi.waitFor(() => expect(document.querySelector('.pokemon-card')).not.toBeNull());
    expect(document.querySelector('.generation-status')).toBeNull();
  });

  it('restores the linked Owlbear token sprite after reverting a battle-only form', async () => {
    history.replaceState({}, '', '/details.html?embedded=true');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ natures: [], evolutionsRemaining: 0 }))));
    const syncImages: string[] = [];
    vi.stubGlobal('parent', {
      postMessage(message: any) {
        if (message.type !== 'ptu-owlbear-command') return;
        if (message.command === 'sync-token') syncImages.push(message.payload.pokemon.imageUrl);
        queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', {
          origin: location.origin,
          data: {
            type: 'ptu-owlbear-command-result', requestId: message.requestId, ok: true,
            token: { id: 'token-1', visible: true }
          }
        })));
      }
    });
    localStorage.setItem('selectedPokemon', JSON.stringify({
      id: 448, name: 'Lucario', level: 50, stats: { HP: 16, atk: 22, def: 13, spA: 27, spD: 17, spe: 18 },
      battleOnlyForms: [{ name: 'Mega Evolution', icon: '448-mega', stats: { atk: 4 } }],
      owlbear: { tokenId: 'token-1', trackers: 'none' }
    }));
    instances.push(mount(DetailsApp, { target: document.getElementById('app')! }));
    await vi.waitFor(() => expect(document.querySelector('.owlbear-token-status')?.textContent).toBe('Token linked'));
    const toggle = document.querySelector<HTMLButtonElement>('.battle-only-forms-section button')!;
    const headerImage = document.querySelector<HTMLImageElement>('.pokemon-header-image')!;
    for (let cycle = 0; cycle < 2; cycle++) {
      toggle.click();
      await vi.waitFor(() => expect(syncImages).toHaveLength(cycle * 2 + 1));
      expect(syncImages.at(-1)).toContain('/448-mega.png');
      expect(headerImage.src).toContain('/448-mega.png');
      toggle.click();
      await vi.waitFor(() => expect(syncImages).toHaveLength(cycle * 2 + 2));
      expect(syncImages.at(-1)).toContain('/448.png');
      expect(headerImage.src).toContain('/448.png');
    }
  });

  it('synchronizes initiative changes to the linked Owlbear token', async () => {
    history.replaceState({}, '', '/details.html?embedded=true');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ natures: [], evolutionsRemaining: 0 }))));
    const synchronizedInitiatives: number[] = [];
    vi.stubGlobal('parent', {
      postMessage(message: any) {
        if (message.type !== 'ptu-owlbear-command') return;
        if (message.command === 'sync-token') synchronizedInitiatives.push(message.payload.pokemon.initiative);
        queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', {
          origin: location.origin,
          data: {
            type: 'ptu-owlbear-command-result', requestId: message.requestId, ok: true,
            token: { id: 'token-1', visible: true }
          }
        })));
      }
    });
    localStorage.setItem('selectedPokemon', JSON.stringify({
      id: 25, name: 'Pikachu', level: 12, stats: { HP: 7, atk: 10, def: 6, spA: 8, spD: 7, spe: 10 },
      owlbear: { tokenId: 'token-1', trackers: 'none', initiative: 'prettysordid' }
    }));
    instances.push(mount(DetailsApp, { target: document.getElementById('app')! }));
    await vi.waitFor(() => expect(document.querySelector('.owlbear-token-status')?.textContent).toBe('Token linked'));

    document.querySelector<HTMLButtonElement>('button[aria-label="Increase initiative bonus by 5"]')!.click();
    await vi.waitFor(() => expect(synchronizedInitiatives).toEqual([15]));

    const speedCombatStage = document.querySelector<HTMLInputElement>('input[aria-label="Speed combat stage"]')!;
    speedCombatStage.value = '1';
    speedCombatStage.dispatchEvent(new Event('input', { bubbles: true }));
    speedCombatStage.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(synchronizedInitiatives).toEqual([15, 17]));
  });

  it('adds generated Pokémon to history only when their card is opened', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      const body = url.includes('/fandexes') ? { fandexes: [] }
        : url.includes('/natures') ? { natures: [] }
        : url.includes('/generate?') ? { id: 25, name: 'Pikachu', level: 12, stats: { HP: 5 }, types: ['Electric'], owlbear: {} }
        : url.includes('/list') ? { species: ['Pikachu'] }
        : url.includes('/habitats') ? { habitats: ['Forest'] }
        : { types: ['Electric'] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    vi.spyOn(window, 'open').mockImplementation(() => null);
    instances.push(mount(GeneratorApp, { target: document.getElementById('app')! }));
    await vi.waitFor(() => expect(document.querySelector('button[type="submit"]')).not.toBeNull());

    document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await vi.waitFor(() => expect(document.querySelector('.pokemon-card')).not.toBeNull());
    expect(JSON.parse(localStorage.getItem('ptu-pokemon-history-v1') || '[]')).toHaveLength(0);

    document.querySelector<HTMLButtonElement>('.pokemon-card')!.click();
    expect(JSON.parse(localStorage.getItem('ptu-pokemon-history-v1') || '[]')).toHaveLength(1);
  });

  it('mounts the generator and hydrates API-backed options', async () => {
    localStorage.setItem('ptu-generator-preferences-v1', JSON.stringify({ fandex: ['Variant'] }));
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      const body = url.includes('/fandexes') ? { fandexes: [{ key: 'variant', name: 'Variant' }] }
        : url.includes('/natures') ? { natures: [{ name: 'Brave', raise: 'Attack', lower: 'Speed' }] }
        : url.includes('/list') ? { species: ['Pikachu'] }
        : url.includes('/habitats') ? { habitats: ['Forest'] }
        : { types: ['Electric'] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    instances.push(mount(GeneratorApp, { target: document.getElementById('app')! }));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Generation Settings'));
    await vi.waitFor(() => expect(Array.from(document.querySelectorAll('label')).some(label => label.textContent?.includes('Variant'))).toBe(true));
    expect(Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(input => input.parentElement?.textContent?.includes('Variant'))?.checked).toBe(true);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('fandex=variant'))).toBe(true);
    expect(document.querySelector('form')).not.toBeNull();
    const dataset = document.querySelector<HTMLSelectElement>('#dataset')!;
    dataset.value = 'community';
    dataset.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(dataset.closest('.form-group')?.classList.contains('pref-changed-group')).toBe(true);
    const helpButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.option-help'));
    expect(helpButtons).toHaveLength(3);
    expect(helpButtons.every(button => button.textContent === '?' && Boolean(button.title))).toBe(true);
    expect(Array.from(document.querySelector<HTMLSelectElement>('select[aria-label="Fixed nature"]')!.options).find(option => option.value === 'Brave')?.textContent).toBe('Brave (+Attack / −Speed)');

    const reset = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Reset'))!;
    reset.click();
    await tick();
    expect(dataset.value).toBe('core');
    expect(Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(input => input.parentElement?.textContent?.includes('Variant'))?.checked).toBe(false);
    expect(JSON.parse(localStorage.getItem('ptu-generator-preferences-v1') || '{}')).toMatchObject({ dataset: 'core', fandex: [] });
    const forceShiny = document.querySelector<HTMLInputElement>('input[type="radio"][value="force"]')!;
    const oddsMode = document.querySelector<HTMLInputElement>('input[type="radio"][value="odds"]')!;
    const shinyGroup = forceShiny.closest('.form-group')!;
    const odds = shinyGroup.querySelector<HTMLInputElement>('input[type="number"]')!;
    forceShiny.click();
    await tick();
    expect(forceShiny.classList.contains('pref-changed-control')).toBe(true);
    expect(odds.disabled).toBe(true);
    expect(odds.classList.contains('pref-changed-control')).toBe(false);
    oddsMode.click();
    await tick();
    odds.value = '5';
    odds.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(odds.matches('.pref-changed-control:not(:disabled)')).toBe(true);
    forceShiny.click();
    await tick();
    expect(odds.matches('.pref-changed-control:not(:disabled)')).toBe(false);
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes('dataset=core') && !String(input).includes('fandex='))).toBe(true));

    const advancedToggle = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Advanced'))!;
    const customizationToggle = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Customization'))!;
    const owlbearToggle = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Owlbear Rodeo'))!;
    expect(advancedToggle.querySelector('.advanced-menu-icon')?.textContent).toBe('⚡');
    expect(customizationToggle.querySelector('.advanced-menu-icon')?.textContent).toBe('🎨');
    expect(owlbearToggle.querySelector('.owlbear-menu-icon')?.getAttribute('src')).toBe('/owlbear-logo.svg');
    advancedToggle.click();
    await tick();
    const multiplicative = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]')).find(input => input.parentElement?.textContent?.includes('Multiplicative (Vanilla)'))!;
    expect(multiplicative.checked).toBe(true);
    expect(Array.from(document.querySelectorAll('label')).some(label => label.textContent?.includes('Additive (Homebrew)'))).toBe(true);

    owlbearToggle.click();
    await tick();
    expect(Array.from(document.querySelectorAll('label')).find(label => label.textContent?.includes('Token visible'))?.classList.contains('inline-option')).toBe(true);
  });

  it('offers Nuclear as a type when the Uranium FanDex is selected', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      const body = url.includes('/fandexes') ? { fandexes: [{ key: 'uranium', name: 'Uranium' }] }
        : url.includes('/natures') ? { natures: [] }
        : url.includes('/list') ? { species: [] }
        : url.includes('/habitats') ? { habitats: [] }
        : { types: ['Fire', 'Water'] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    instances.push(mount(GeneratorApp, { target: document.getElementById('app')! }));
    await vi.waitFor(() => expect(Array.from(document.querySelectorAll('label')).some(label => label.textContent?.includes('Uranium'))).toBe(true));

    document.querySelector<HTMLInputElement>('input[type="radio"][value="type"]')!.click();
    await tick();
    const typeSelect = document.querySelector<HTMLSelectElement>('#type')!;
    expect(Array.from(typeSelect.options).some(option => option.value === 'Nuclear')).toBe(false);
    const uranium = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(input => input.parentElement?.textContent?.includes('Uranium'))!;
    uranium.click();

    await vi.waitFor(() => expect(Array.from(typeSelect.options).some(option => option.value === 'Nuclear')).toBe(true));
  });

  it('mounts an editable details sheet from local storage', async () => {
    history.replaceState({}, '', '/details.html?embedded=true');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const body = String(input).includes('/natures') ? { natures: [{ name: 'Brave', raise: 'Attack', lower: 'Speed' }] } : { evolutionsRemaining: 0 };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    localStorage.setItem('selectedPokemon', JSON.stringify({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 7, atk: 10, def: 6, spA: 8, spD: 7, spe: 10 },
      baseStats: { HP: 5, Attack: 6, Defense: 4, 'Special Attack': 7, 'Special Defense': 5, Speed: 8 },
      baseWithNature: { HP: 5, atk: 8, def: 4, spA: 7, spD: 5, spe: 6 }, nature: { name: 'Brave', raise: 'Attack', lower: 'Speed' },
      moves: [], abilities: [{ name: 'Static', frequency: 'Static', target: 'The user', effect: 'Paralyzes on contact.', customRule: 'Also works in rain.', requirements: ['Electric Type', 'Novice Focus'], sourceTier: 'basic', sourceSlot: 'Basic Ability 1' }], capabilities: ['Overland 5', 'Underdog'], skills: { Acrobatics: '3d6+2' }, pokeEdges: [], otherInfo: { sizeCategory: 'Small', hatch_rate: 10, gender: 'Female' },
      battleOnlyForms: [{ name: 'Charged Form', icon: '25-charged', types: ['Unchanged'], stats: { atk: 4, def: 2, spA: 2, spe: 2 }, ability: { name: 'Adaptability' } }],
      owlbear: { trackers: 'owltrackers', initiative: 'none', diceRoller: 'justdices', visible: true }
    }));
    instances.push(mount(DetailsApp, { target: document.getElementById('app')! }));
    await tick();
    expect(document.body.textContent).toContain('#25 Pikachu');
    expect(document.body.textContent).toContain('Type Effectiveness');
    expect(document.body.textContent).toContain('Moves');
    expect(document.querySelector('.details-content')).not.toBeNull();
    expect(document.body.textContent).toContain('Size Category:');
    expect(document.body.textContent).toContain('Hatch Rate:');
    expect(document.querySelector<HTMLSelectElement>('.gender-select')?.value).toBe('Female');
    expect(document.querySelectorAll('.stats-table-heading span')).toHaveLength(6);
    expect(document.querySelector('.base-relation-summary')?.textContent?.replace(/\s+/g, '')).toBe('Atk>SpAtk>Spd>HP=SpDef>Def');
    expect(document.querySelectorAll('.stat-relation-checkbox')).toHaveLength(6);
    expect(document.querySelectorAll('.nature-indicator')).toHaveLength(2);
    const attackBase = document.querySelector<HTMLInputElement>('input[aria-label="Attack base stat after Nature"]')!;
    expect(attackBase.value).toBe('8');
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Attack level points"]')?.value).toBe('2');
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Attack bonus"]')?.value).toBe('0');
    expect(document.querySelector('.pokemon-header input[aria-label="Level"]')).not.toBeNull();
    expect(document.querySelector('.incoming-damage-block .hp-summary input[aria-label="Current HP"]')).not.toBeNull();
    expect(document.querySelector('.incoming-damage-block .hp-summary input[aria-label="Maximum HP"]')).not.toBeNull();
    expect(document.querySelector('.other-info-panel input[aria-label="HP Formula"]')).not.toBeNull();
    expect(document.querySelector<HTMLDetailsElement>('.other-info-panel')?.open).toBe(false);
    expect(document.querySelector<HTMLDetailsElement>('.capture-rate-panel')?.open).toBe(false);
    expect(document.querySelector('.other-info-panel .nature-field > strong')?.textContent).toBe('Nature:');
    const attackRelation = document.querySelector<HTMLInputElement>('input[aria-label="Keep Attack in Base Relation"]')!;
    attackRelation.click();
    await tick();
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).ignoreBaseRelation).toBe('atk');
    expect(Array.from(document.querySelectorAll('.br-stat')).find(stat => stat.textContent === 'Atk')?.classList.contains('br-stat-ignored')).toBe(true);
    expect(document.querySelector<HTMLTextAreaElement>('.capability-no-value-input')?.value).toBe('Underdog');
    expect(document.querySelector<HTMLInputElement>('.capability-value-input')?.value).toBe('5');
    const skillRollButton = document.querySelector('button[aria-label="Roll Acrobatics"]');
    expect(skillRollButton?.textContent).toBe('Roll');
    expect(skillRollButton?.classList.contains('copy-roll-formula-btn')).toBe(true);
    expect(document.querySelector('.ability-source-slot')?.textContent).toContain('Basic Ability 1');
    const abilityCard = document.querySelector('.section-card .ability-property')?.parentElement;
    expect(abilityCard?.textContent).toContain('Target: The user');
    expect(abilityCard?.textContent).toContain('Custom Rule: Also works in rain.');
    expect(abilityCard?.textContent).toContain('Requirements: Electric Type, Novice Focus');
    const capabilitiesHeading = Array.from(document.querySelectorAll('.section-title')).find(heading => heading.textContent?.includes('Capabilities'))!;
    const battleFormsSection = document.querySelector('.battle-only-forms-section');
    expect(capabilitiesHeading.compareDocumentPosition(battleFormsSection!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(battleFormsSection?.textContent).toContain('Charged Form');
    expect(battleFormsSection?.textContent).toContain('Adaptability');
    const transformButton = Array.from(battleFormsSection!.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Transform')!;
    transformButton.click();
    await tick();
    const transformed = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(transformed.activeBattleOnlyForm).toBe('Charged Form');
    expect(transformed.activeBattleOnlyFormIcon).toBe('25-charged');
    expect(transformed.statBonuses.atk).toBe(4);
    expect(transformed.stats.atk).toBe(14);
    expect(transformed.abilities.some((ability: { name: string }) => ability.name === 'Adaptability')).toBe(true);
    const revertButton = Array.from(battleFormsSection!.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Revert')!;
    revertButton.click();
    await tick();
    const reverted = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(reverted.activeBattleOnlyForm).toBeUndefined();
    expect(reverted.statBonuses.atk).toBe(0);
    expect(reverted.stats.atk).toBe(10);
    expect(reverted.abilities.some((ability: { name: string }) => ability.name === 'Adaptability')).toBe(false);
    const integrationBadges = Array.from(document.querySelectorAll('.owlbear-integration-status span'));
    expect(integrationBadges.map(badge => badge.textContent)).toEqual(['Owl Trackers', 'Initiative', 'JustDices']);
    expect(integrationBadges.map(badge => badge.classList.contains('active'))).toEqual([true, false, true]);

    const configure = document.querySelector<HTMLButtonElement>('button[aria-label="Configure Owlbear integrations"]')!;
    configure.click();
    await tick();
    let integrationDialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="owlbear-settings-title"]')!;
    const selects = Array.from(integrationDialog.querySelectorAll('select'));
    expect(selects.map(select => select.value)).toEqual(['owltrackers', 'none', 'justdices']);
    selects[0].value = 'none';
    selects[0].dispatchEvent(new Event('change', { bubbles: true }));
    Array.from(integrationDialog.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Cancel')!.click();
    await tick();
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).owlbear.trackers).toBe('owltrackers');
    expect(document.querySelector('dialog')).toBeNull();

    configure.click();
    await tick();
    integrationDialog = document.querySelector<HTMLDialogElement>('dialog')!;
    const savedSelections = Array.from(integrationDialog.querySelectorAll('select'));
    expect(savedSelections[0].value).toBe('owltrackers');
    ['none', 'turnraider', 'none'].forEach((value, index) => {
      savedSelections[index].value = value;
      savedSelections[index].dispatchEvent(new Event('change', { bubbles: true }));
    });
    integrationDialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await tick();
    expect(document.querySelector('dialog')).toBeNull();
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).owlbear).toMatchObject({ trackers: 'none', initiative: 'turnraider', diceRoller: 'none' });
    expect(integrationBadges.map(badge => badge.textContent)).toEqual(['Trackers', 'Turn Raider', 'Dice Roller']);
    expect(integrationBadges.map(badge => badge.classList.contains('active'))).toEqual([false, true, false]);

    const attackLevel = document.querySelector<HTMLInputElement>('input[aria-label="Attack level points"]')!;
    attackLevel.value = '-2';
    attackLevel.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    const saved = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(saved.distributedPoints.atk).toBe(-2);
    expect(saved.stats.atk).toBe(6);

    const attackBonus = document.querySelector<HTMLInputElement>('input[aria-label="Attack bonus"]')!;
    attackBonus.value = '3';
    attackBonus.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    const savedWithBonus = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(savedWithBonus.statBonuses.atk).toBe(3);
    expect(savedWithBonus.distributedPoints.atk).toBe(-2);
    expect(savedWithBonus.stats.atk).toBe(9);

    (Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('+ Skill'))!).click();
    await tick();
    expect(document.querySelectorAll('.skill-row')).toHaveLength(2);

    const otherInfo = document.querySelector<HTMLDetailsElement>('.other-info-panel')!;
    otherInfo.open = false;
    otherInfo.dispatchEvent(new Event('toggle'));
    const nature = document.querySelector<HTMLSelectElement>('#natureSelect')!;
    await vi.waitFor(() => expect(nature.options.length).toBeGreaterThan(0));
    nature.value = 'Brave';
    nature.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(otherInfo.open).toBe(false);

    const typeEditor = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Edit') && button.closest('.pokemon-types-row'))!;
    typeEditor.click();
    await tick();
    expect(document.querySelectorAll('.type-picker .type-choice')).toHaveLength(19);
    expect(document.querySelector('.type-picker input[type="checkbox"]')).toBeNull();
    const unselectedTypes = Array.from(document.querySelectorAll<HTMLButtonElement>('.type-picker .type-choice:not(.selected)'));
    unselectedTypes[0].click();
    unselectedTypes[1].click();
    await tick();
    expect(document.querySelectorAll('.type-picker .type-choice.selected')).toHaveLength(3);

    expect(document.querySelector('.capture-rate-panel-summary.advanced-toggle')).not.toBeNull();
    expect(document.querySelector('.capture-rate-display')?.textContent).toContain('Base');
    expect(document.querySelector('.capture-rate-display')?.textContent).toContain('Current');
    expect(document.querySelector('.capture-rate-modifiers .modifiers-grid')).not.toBeNull();
    expect(document.querySelector('.capture-formula')?.textContent).toContain('evolution');
    expect(document.body.textContent).toContain('Stuck:');
    expect(document.body.textContent).toContain('× 10');
    expect(document.querySelector('.incoming-damage-block .hp-damage-controls')).not.toBeNull();
    expect(document.querySelector('.level-hp-info-row')).toBeNull();
    expect(document.querySelector('.hp-summary + .incoming-damage-header')).not.toBeNull();
    const tickButtons = ['Heal one HP tick', 'Lose one HP tick', 'Add one tick of Temp HP', 'Add one injury']
      .map(label => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!);
    expect(tickButtons.every(Boolean)).toBe(true);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Temp HP"]')?.value).toBe('0');
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Injuries"]')?.value).toBe('0');
    tickButtons[2].click();
    await tick();
    const afterTempHp = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(afterTempHp.tempHitPoints).toBe(Math.floor(afterTempHp.hitPointsMax * .1));
    tickButtons[1].click();
    await tick();
    const afterNegativeTick = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(afterNegativeTick.tempHitPoints).toBe(0);
    expect(afterNegativeTick.hitPoints).toBe(afterTempHp.hitPoints);
    tickButtons[2].click();
    await tick();
    tickButtons[3].click();
    await tick();
    const afterInjury = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(afterInjury.captureState.standardCounts.injuries).toBe(1);
    expect(afterInjury.hitPoints).toBeLessThanOrEqual(Math.floor(afterInjury.hitPointsMax * .9));
    expect(document.querySelectorAll('.damage-category-buttons button')).toHaveLength(2);
    const damageInput = document.querySelector<HTMLInputElement>('input[aria-label="Incoming damage"]')!;
    const damageForm = damageInput.closest('form')!;
    damageInput.value = '20';
    damageInput.dispatchEvent(new Event('input', { bubbles: true }));
    damageForm.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await tick();
    const afterDamage = JSON.parse(localStorage.getItem('selectedPokemon')!);
    expect(afterDamage.hitPoints).toBeLessThan(afterInjury.hitPoints);
    expect(afterDamage.tempHitPoints).toBe(0);
    const hpMeter = document.querySelector('[role="meter"][aria-label="Remaining HP"]')!;
    expect(hpMeter.getAttribute('aria-valuetext')).toBe(`${afterDamage.hitPoints} / ${afterDamage.hitPointsMax} HP`);
    expect(Number(hpMeter.getAttribute('aria-valuenow'))).toBeCloseTo(Math.max(0, Math.min(100, afterDamage.hitPoints / afterDamage.hitPointsMax * 100)));
    expect(document.querySelector('.details-right .damage-panel')).toBeNull();
    expect(document.querySelectorAll('.type-effectiveness-item')).toHaveLength(19);
    expect(document.querySelector('.type-effectiveness-header small')).toBeNull();
    const evadeBonus = document.querySelector<HTMLInputElement>('input[aria-label="General evade bonus"]')!;
    expect(evadeBonus.value).toBe('0');
    evadeBonus.value = '9';
    evadeBonus.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).evadeBonus).toBe(9);
    for (const category of ['Physical', 'Special', 'Speed']) {
      expect(document.querySelector(`output[aria-label="${category} evade"]`)?.textContent).toBe('9');
    }
    const initiativeBonus = document.querySelector<HTMLInputElement>('input[aria-label="Initiative bonus or penalty"]')!;
    expect(initiativeBonus.value).toBe('0');
    initiativeBonus.value = '-2';
    initiativeBonus.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).initiativeBonus).toBe(-2);
    expect(document.querySelector('output[aria-label="Initiative total"]')?.textContent).toBe('8');
    const speedCombatStage = document.querySelector<HTMLInputElement>('input[aria-label="Speed combat stage"]')!;
    speedCombatStage.value = '1';
    speedCombatStage.dispatchEvent(new Event('input', { bubbles: true }));
    speedCombatStage.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(document.querySelector('output[aria-label="Initiative total"]')?.textContent).toBe('10');
    document.querySelector<HTMLButtonElement>('button[aria-label="Increase initiative bonus by 5"]')!.click();
    await tick();
    expect(document.querySelector('output[aria-label="Initiative total"]')?.textContent).toBe('15');
    expect(JSON.parse(localStorage.getItem('selectedPokemon')!).initiativeBonus).toBe(3);
    document.querySelector<HTMLButtonElement>('button[aria-label="Decrease initiative bonus by 5"]')!.click();
    await tick();
    expect(document.querySelector('output[aria-label="Initiative total"]')?.textContent).toBe('10');
  });

  it('lets move and ability pickers switch to their global lists', async () => {
    localStorage.setItem('selectedPokemon', JSON.stringify({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 6, def: 4, spA: 7, spD: 5, spe: 8 },
      moves: [], abilities: [], capabilities: [], skills: {}, pokeEdges: []
    }));
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      const body = url.includes('/natures') ? { natures: [] }
        : url.includes('/all-moves') ? [{ name: 'Thunderbolt' }]
        : url.includes('/all-abilities') ? [{ name: 'Static' }]
        : url.includes('/abilities/') ? { advanced: [{ name: 'Lightning Rod', sourceSlot: 'Adv Ability 2' }] }
        : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    instances.push(mount(DetailsApp, { target: document.getElementById('app')! }));
    await tick();

    const abilitySection = Array.from(document.querySelectorAll('.section')).find(section => section.textContent?.includes('Abilities'))!;
    (Array.from(abilitySection.querySelectorAll('button')).find(button => button.textContent?.includes('Edit')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Search all abilities'));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Lightning Rod — Adv Ability 2');
    (Array.from(document.querySelectorAll('button')).find(button => button.textContent?.includes('Search all abilities')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Static'));
    expect(fetchMock.mock.calls.some(call => String(call[0]).includes('/api/pokemon/all-abilities'))).toBe(true);

    (document.querySelector('[role="dialog"] .modal-btn-secondary') as HTMLButtonElement).click();
    await tick();
    const moveSection = Array.from(document.querySelectorAll('.section')).find(section => section.querySelector('.section-title')?.textContent?.includes('Moves'))!;
    (Array.from(moveSection.querySelectorAll('button')).find(button => button.textContent?.includes('Edit')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Search all moves'));
    (Array.from(document.querySelectorAll('button')).find(button => button.textContent?.includes('Search all moves')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Thunderbolt'));
    expect(fetchMock.mock.calls.some(call => String(call[0]).includes('/api/pokemon/all-moves'))).toBe(true);
  });

  it('offers direct JustDices rolls on embedded sheets', async () => {
    history.replaceState({}, '', '/details.html?embedded=true');
    const pokemon = normalizePokemon({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 6, def: 4, spA: 7, spD: 5, spe: 8 },
      moves: [], abilities: [], capabilities: [], skills: {}, pokeEdges: [], owlbear: { diceRoller: 'justdices', trackers: 'owltrackers' }
    });
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave: vi.fn() } }));
    await tick();

    expect(Array.from(document.querySelectorAll('button')).some(button => button.textContent === 'Roll')).toBe(true);
    expect(Array.from(document.querySelectorAll('button')).some(button => button.textContent === 'Crit')).toBe(true);
  });

  it('uses combat-stage-adjusted defense for incoming damage', async () => {
    const pokemon = normalizePokemon({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'],
      stats: { HP: 5, atk: 6, def: 10, spA: 7, spD: 8, spe: 8 },
      combatStages: { def: 2, spD: -1 },
      hitPoints: 100,
      hitPointsMax: 100
    });
    instances.push(mount(IncomingDamage, {
      target: document.getElementById('app')!,
      props: { pokemon, damageType: 'typeless', onsave: vi.fn() }
    }));
    await tick();

    const damageInput = document.querySelector<HTMLInputElement>('input[aria-label="Incoming damage"]')!;
    damageInput.value = '30';
    damageInput.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();

    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('30 − 14');
  });

  it('applies direct damage through immunity and defense, spending temporary HP first', async () => {
    const pokemon = normalizePokemon({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'],
      stats: { HP: 5, atk: 6, def: 40, spA: 7, spD: 30, spe: 8 },
      typeEffectivenessOverrides: { ground: 0 },
      hitPoints: 100, hitPointsMax: 100, tempHitPoints: 8
    });
    const saved: { hp: number; temporary: number }[] = [];
    instances.push(mount(IncomingDamage, {
      target: document.getElementById('app')!,
      props: { pokemon, damageType: 'ground', onsave: () => saved.push({ hp: Number(pokemon.hitPoints), temporary: Number(pokemon.tempHitPoints) }) }
    }));
    await tick();
    const submit = document.querySelector<HTMLButtonElement>('.hp-damage-btn')!;
    expect(submit.disabled).toBe(true);
    const input = document.querySelector<HTMLInputElement>('[aria-label="Incoming damage"]')!;
    input.value = '30';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 0');

    const modes = document.querySelectorAll<HTMLButtonElement>('[aria-label="Damage mode"] button');
    modes[1].click();
    await tick();
    expect(modes[1].getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[aria-label="Damage type"]')).toBeNull();
    expect(document.querySelector('[aria-label="Damage class"]')).toBeNull();
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 30');
    expect(document.querySelector('.damage-hp-preview')?.textContent).toContain('Temp HP 8 → 0');
    expect(document.querySelector('.damage-hp-preview')?.textContent).toContain('HP 100 → 78');
    submit.click();
    await tick();
    expect(saved).toEqual([{ hp: 78, temporary: 0 }]);

    modes[0].click();
    await tick();
    expect(document.querySelector<HTMLSelectElement>('[aria-label="Damage type"]')?.value).toBe('ground');
    expect(input.value).toBe('30');
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 0');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(submit.disabled).toBe(true);
    expect(document.querySelector('.hp-damage-preview')).toBeNull();
  });

  it('saves DR and applies it after attack calculations and direct damage, before temporary HP', async () => {
    const pokemon = normalizePokemon({
      name: 'Testmon', level: 12, types: ['Electric'],
      stats: { HP: 5, def: 10 }, hitPoints: 100, hitPointsMax: 100, tempHitPoints: 5
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ natures: [], evolutionsRemaining: 0 }))));
    localStorage.setItem('selectedPokemon', JSON.stringify(pokemon));
    instances.push(mount(DetailsApp, { target: document.getElementById('app')! }));
    await tick();
    const saved = () => JSON.parse(localStorage.getItem('selectedPokemon')!);
    const type = document.querySelector<HTMLSelectElement>('[aria-label="Damage type"]')!;
    type.value = 'ground';
    type.dispatchEvent(new Event('change', { bubbles: true }));
    const input = document.querySelector<HTMLInputElement>('[aria-label="Incoming damage"]')!;
    input.value = '30';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const dr = document.querySelector<HTMLInputElement>('[aria-label="Damage Reduction"]')!;
    expect(dr.value).toBe('0');
    dr.value = '8';
    dr.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(saved().damageReduction).toBe(8);
    // (30 - 10 defense) × 1.5 effectiveness - 8 DR = 22.
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 22');
    expect(document.querySelector('.damage-hp-preview')?.textContent).toContain('HP 100 → 83');
    document.querySelector<HTMLButtonElement>('.hp-damage-btn')!.click();
    await tick();
    expect(saved()).toMatchObject({ hitPoints: 83, tempHitPoints: 0, damageReduction: 8 });

    document.querySelectorAll<HTMLButtonElement>('[aria-label="Damage mode"] button')[1].click();
    await tick();
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 22');
    dr.value = '50';
    dr.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 1');
    document.querySelector<HTMLButtonElement>('.hp-damage-btn')!.click();
    await tick();
    expect(saved()).toMatchObject({ hitPoints: 82, damageReduction: 50 });

    const ignoreDr = document.querySelector<HTMLInputElement>('.ignore-dr-option input')!;
    expect(ignoreDr.checked).toBe(false);
    ignoreDr.click();
    await tick();
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 30');
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('DR ignored');
    document.querySelector<HTMLButtonElement>('.hp-damage-btn')!.click();
    await tick();
    expect(saved()).toMatchObject({ hitPoints: 52, damageReduction: 50 });
    ignoreDr.click();
    await tick();
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 1');
    ignoreDr.click();
    await tick();
    document.querySelectorAll<HTMLButtonElement>('[aria-label="Damage mode"] button')[0].click();
    await tick();
    expect(document.querySelector('.ignore-dr-option')).toBeNull();
    expect(document.querySelector('.hp-damage-preview')?.textContent).toContain('Final: 1');
  });

  it('shows STAB as a toggle that updates the damage base', async () => {
    const onsave = vi.fn();
    const pokemon = normalizePokemon({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 6, def: 4, spA: 7, spD: 5, spe: 8 },
      moves: [{ name: 'Thunder Shock', type: 'Electric', class: 'Special', damageBase: damageBase(4) }], capabilities: [], skills: {}
    });
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } }));
    await tick();

    const stab = document.querySelector<HTMLButtonElement>('[aria-label="Remove STAB from Thunder Shock"]')!;
    expect(stab).not.toBeNull();
    expect(stab.getAttribute('aria-pressed')).toBe('true');
    expect(stab.closest('.db-identity')?.textContent).toContain('DB6');

    stab.click();
    await tick();
    expect(pokemon.moves?.[0]).toMatchObject({ damageBase: { short: 'DB4', stab: false }, stabCustomized: true });
    expect(onsave).toHaveBeenCalledOnce();
  });

  it('lets a Versatile move switch to Physical and Special by clicking its class', async () => {
    const onsave = vi.fn();
    const pokemon = normalizePokemon({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 6, def: 4, spA: 7, spD: 5, spe: 8 },
      moves: [{ name: 'Hidden Power', type: 'Normal', class: 'Versatile', damageBase: damageBase(4) }], capabilities: [], skills: {}
    });
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } }));
    await tick();

    const moveClass = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Versatile')!;
    moveClass.click();
    await tick();
    expect(pokemon.moves?.[0].class).toBe('physical');
    expect(onsave).toHaveBeenCalledOnce();

    moveClass.click();
    await tick();
    expect(pokemon.moves?.[0].class).toBe('special');
    expect(onsave).toHaveBeenCalledTimes(2);
  });

  it('lets an existing move AC be edited', async () => {
    const onsave = vi.fn();
    const pokemon = normalizePokemon({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 6, def: 4, spA: 7, spD: 5, spe: 8 },
      moves: [{ name: 'Thunder Shock', type: 'Electric', class: 'Special', ac: 2, damageBase: damageBase(4) }], capabilities: [], skills: {}
    });
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } }));
    await tick();

    const ac = document.querySelector<HTMLInputElement>('[aria-label="Thunder Shock AC"]')!;
    expect(ac.value).toBe('2');
    ac.value = '4';
    ac.dispatchEvent(new Event('change', { bubbles: true }));

    expect(pokemon.moves?.[0].ac).toBe(4);
    expect(onsave).toHaveBeenCalledOnce();
  });

  it('lays out custom moves like regular moves with compact fields', async () => {
    const onsave = vi.fn();
    const pokemon = normalizePokemon({
      id: 25, name: 'Pikachu', level: 12, types: ['Electric'], stats: { HP: 5, atk: 6, def: 4, spA: 7, spD: 5, spe: 8 },
      moves: [], capabilities: [], skills: {}
    });
    const editor = mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } });
    instances.push(editor);
    await tick();

    const blank = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Blank'))!;
    blank.click();
    await tick();

    expect(pokemon.moves?.[0]).toMatchObject({ type: 'Typeless', class: 'Physical', db: 4, damageBase: { short: 'DB4', stab: false }, editable: true });
    await unmount(editor);
    instances = [];
    document.body.innerHTML = '<div id="app"></div>';
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } }));
    await tick();
    const customCard = document.querySelector<HTMLElement>('.custom-move-heading')!.closest<HTMLElement>('.section-card.move')!;
    const heading = customCard.querySelector('.custom-move-heading')!;
    expect(Array.from(heading.children).map(element => [
      element.classList.contains('custom-move-name-input'),
      element.classList.contains('move-type-picker'),
      element.classList.contains('custom-move-class-input')
    ])).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true]
    ]);
    expect(customCard.querySelector('.move-type-picker')?.textContent).toBe('Typeless');
    const classSelect = customCard.querySelector<HTMLSelectElement>('.custom-move-class-input')!;
    expect(classSelect.classList.contains('move-badge')).toBe(true);
    expect(classSelect.classList.contains('move-class-physical')).toBe(true);
    expect(Array.from(classSelect.options).map(option => option.value)).toEqual(['Physical', 'Special', 'Status', 'Versatile']);
    expect(classSelect.value).toBe('Physical');
    const range = customCard.querySelector('.custom-move-meta-row .section-card-field:first-child')!;
    const ac = customCard.querySelector<HTMLInputElement>('.custom-move-ac-input')!;
    expect(range.textContent).toContain('Range:');
    expect(range.compareDocumentPosition(ac) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const frequency = customCard.querySelector<HTMLInputElement>('.custom-move-frequency-input')!;
    expect(ac.compareDocumentPosition(frequency) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const dbBand = customCard.querySelector('.db-field')!;
    expect(dbBand.querySelector('.db-identity')?.textContent).toContain('DB4STAB');
    expect(Array.from(dbBand.querySelectorAll('.copy-roll-formula-btn')).map(button => button.textContent)).toEqual(['Copy', 'Crit']);
    expect(dbBand.querySelector('.db-formula')?.textContent).toBe('1d8+6+6');
  });

  it('shows all Double Strike damage outcomes instead of the regular rolls', async () => {
    const pokemon = normalizePokemon({
      id: 236, name: 'Tyrogue', level: 12, types: ['Fighting'], stats: { HP: 5, atk: 8, def: 5, spA: 3, spD: 4, spe: 6 },
      moves: [{ name: 'Double Kick', type: 'Fighting', class: 'Physical', range: 'Melee, 1 Target, Double Strike', damageBase: damageBase(3) }], capabilities: [], skills: {}
    });
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave: vi.fn() } }));
    await tick();

    const card = Array.from(document.querySelectorAll('.move')).find(item => item.textContent?.includes('Double Kick'))!;
    expect(card.querySelectorAll('.multi-strike-case')).toHaveLength(5);
    expect(Array.from(card.querySelectorAll('.multi-strike-label')).map(item => item.textContent)).toEqual([
      '1 hit · 0 crit', '1 hit · 1 crit', '2 hits · 0 crit', '2 hits · 1 crit', '2 hits · 2 crits'
    ]);
    expect(card.querySelector('.multi-strike-badge')?.textContent).toBe('Double Strike');
  });

  it('shows all Five Strike hit outcomes', async () => {
    const pokemon = normalizePokemon({
      id: 190, name: 'Aipom', level: 12, types: ['Normal'], stats: { HP: 5, atk: 8, def: 5, spA: 3, spD: 4, spe: 6 },
      moves: [{ name: 'Fury Swipes', type: 'Normal', class: 'Physical', range: 'Melee, 1 Target, Five Strike', damageBase: damageBase(3) }], capabilities: [], skills: {}
    });
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave: vi.fn() } }));
    await tick();

    const card = Array.from(document.querySelectorAll('.move')).find(item => item.textContent?.includes('Fury Swipes'))!;
    expect(card.querySelectorAll('.multi-strike-case')).toHaveLength(5);
    expect(Array.from(card.querySelectorAll('.multi-strike-label')).map(item => item.textContent)).toEqual([
      '1 hit · d8: 1', '2 hits · d8: 2–3', '3 hits · d8: 4–6', '4 hits · d8: 7', '5 hits · d8: 8'
    ]);
    expect(card.querySelector('.multi-strike-badge')?.textContent).toBe('Five Strike');
    expect(Array.from(card.querySelectorAll('.multi-strike-case')).every(row => Array.from(row.querySelectorAll('button')).some(button => button.textContent === 'Crit'))).toBe(true);
  });

  it('shows Nuclear in type effectiveness when Uranium was selected for generation', async () => {
    const pokemon = normalizePokemon({
      id: 1, name: 'Orchynx', level: 1, types: ['Grass', 'Steel'], stats: { HP: 1 }, fandex: ['uranium']
    });
    const onselect = vi.fn();
    instances.push(mount(TypeEffectiveness, {
      target: document.getElementById('app')!,
      props: { pokemon, selected: 'typeless', onselect, onsave: vi.fn() }
    }));
    await tick();

    expect(document.querySelectorAll('.type-effectiveness-item')).toHaveLength(20);
    const nuclear = Array.from(document.querySelectorAll<HTMLElement>('.type-effectiveness-item')).find(item => item.textContent?.includes('Nuclear'))!;
    expect(nuclear?.textContent).toContain('1x');
    nuclear.querySelector<HTMLElement>('.type-eff-value-cell')!.click();
    expect(onselect).toHaveBeenCalledWith('nuclear');
    nuclear.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onselect).toHaveBeenCalledTimes(2);
  });

  it('marks a manually modified base stat', async () => {
    const pokemon = normalizePokemon({
      id: 1, name: 'Testmon', level: 10, types: ['Normal'],
      baseStats: { HP: 5, Attack: 6, Defense: 7, 'Special Attack': 8, 'Special Defense': 9, Speed: 10 },
      baseWithNature: { HP: 5, atk: 6, def: 7, spA: 8, spD: 9, spe: 10 },
      stats: { HP: 5, atk: 6, def: 7, spA: 8, spD: 9, spe: 10 },
      nature: { name: 'Composed' }
    });
    const editor = mount(StatsEditor, {
      target: document.getElementById('app')!, props: { pokemon, onsave: vi.fn() }
    });
    await tick();

    expect(document.querySelector('.base-modified-indicator')).toBeNull();
    const speedBase = document.querySelector<HTMLInputElement>('input[aria-label="Speed base stat after Nature"]')!;
    speedBase.value = '11';
    speedBase.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();

    expect(pokemon.baseStats?.Speed).toBe(11);
    await unmount(editor);
    document.getElementById('app')!.innerHTML = '';
    instances.push(mount(StatsEditor, {
      target: document.getElementById('app')!, props: { pokemon, onsave: vi.fn() }
    }));
    await tick();
    expect(document.querySelector('[data-stat="spe"] .base-modified-indicator')?.getAttribute('title')).toBe('Original base stat: 10');
  });

  it('uses a text action for copying skill rolls outside Owlbear', async () => {
    const pokemon = normalizePokemon({
      id: 1, name: 'Testmon', level: 10, types: ['Normal'], stats: { HP: 5 },
      skills: { Acrobatics: '3d6' }, owlbear: { diceRoller: 'none' }
    });
    instances.push(mount(SkillsEditor, {
      target: document.getElementById('app')!, props: { pokemon, embedded: false, onsave: vi.fn() }
    }));
    await tick();

    expect(document.querySelector('button[aria-label="Copy Acrobatics roll"]')?.textContent).toBe('Copy Roll');
    expect(document.body.textContent).not.toContain('🎲');
  });

  it('lets users change move types and offers Typeless and Uranium Nuclear for moves and species', async () => {
    const pokemon = normalizePokemon({
      id: 1, name: 'Orchynx', level: 1, types: ['Grass', 'Steel'], stats: { HP: 1 }, fandex: ['uranium'],
      moves: [{ name: 'Leaf Blade', type: 'Grass', class: 'Physical', damageBase: damageBase(5) }]
    });
    const onsave = vi.fn();
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } }));
    await tick();

    const moveCard = Array.from(document.querySelectorAll('.move')).find(card => card.textContent?.includes('Leaf Blade'))!;
    expect(moveCard.querySelector('.section-card-header')?.textContent).toContain('Grass');
    expect(moveCard.querySelector('.section-card-header')?.textContent).toContain('Physical');
    expect(moveCard.querySelector('.move-meta-row')?.textContent).not.toContain('Type:');
    expect(moveCard.querySelector('.move-meta-row')?.textContent).not.toContain('Class:');
    document.querySelector<HTMLButtonElement>('[aria-label="Change Leaf Blade type"]')!.click();
    await tick();
    expect(Array.from(document.querySelectorAll('.type-choice')).map(button => button.textContent)).toContain('Typeless');
    expect(Array.from(document.querySelectorAll('.type-choice')).map(button => button.textContent)).toContain('Nuclear');
    document.querySelector<HTMLButtonElement>('.type-choice.type-typeless')!.click();
    document.querySelector<HTMLButtonElement>('[role="dialog"] .modal-btn-primary')!.click();
    await tick();
    expect(pokemon.moves?.[0].type).toBe('Typeless');
    expect(onsave).toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('[aria-label="Change Leaf Blade type"]')!.click();
    await tick();
    document.querySelector<HTMLButtonElement>('.type-choice.type-nuclear')!.click();
    document.querySelector<HTMLButtonElement>('[role="dialog"] .modal-btn-primary')!.click();
    await tick();
    expect(pokemon.moves?.[0].type).toBe('Nuclear');

    await unmount(instances.pop()!);
    document.body.innerHTML = '<div id="app"></div>';
    instances.push(mount(TypesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } }));
    await tick();
    document.querySelector<HTMLButtonElement>('.pokemon-types-row .edit-bn')!.click();
    await tick();
    expect(Array.from(document.querySelectorAll('.type-choice')).map(button => button.textContent)).toContain('Typeless');
    expect(Array.from(document.querySelectorAll('.type-choice')).map(button => button.textContent)).toContain('Nuclear');
  });

  it('edits range keywords as badges with inline numeric values', async () => {
    const pokemon = normalizePokemon({
      id: 236, name: 'Tyrogue', level: 12, types: ['Fighting'], stats: { HP: 5, atk: 8, def: 5, spA: 3, spD: 4, spe: 6 },
      moves: [{ name: 'Custom Strike', type: 'Fighting', class: 'Physical', range: '6, 1 Target, Close Blast 2, [[keyword:Double Strike]], Weird Thing' }]
    });
    const onsave = vi.fn();
    instances.push(mount(MovesEditor, { target: document.getElementById('app')!, props: { pokemon, onsave } }));
    await tick();

    document.querySelector<HTMLButtonElement>('[aria-label="Edit Custom Strike range keywords"]')!.click();
    await tick();
    const dialog = () => document.querySelector('[role="dialog"]')!;
    const chip = (label: string) => Array.from(dialog().querySelectorAll<HTMLButtonElement>('.range-chip button')).find(button => button.textContent === label)!;
    const setValue = async (label: string, value: string) => {
      const input = dialog().querySelector<HTMLInputElement>(`[aria-label="${label} value"]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
    };

    await setValue('Range', '8');
    await setValue('Targets', '2');
    chip('Cone').click();
    await tick();
    await setValue('Cone', '3');
    chip('Double Strike').click();
    chip('Friendly').click();
    await tick();
    expect(dialog().querySelector('.modal-info-box')?.textContent).toContain('8, 2 Targets, Cone 3, Close Blast 2, Friendly, Weird Thing');

    document.querySelector<HTMLButtonElement>('[role="dialog"] .modal-btn-primary')!.click();
    await tick();

    expect(pokemon.moves?.[0].range).toBe('8, 2 Targets, Cone 3, Close Blast 2, [[keyword:Friendly]], Weird Thing');
    expect(onsave).toHaveBeenCalled();
  });
});
