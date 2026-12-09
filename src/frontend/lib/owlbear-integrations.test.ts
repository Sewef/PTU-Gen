import { describe, expect, it } from 'vitest';
import { integrationActive, integrationLabel, OWLBEAR_INTEGRATIONS } from './owlbear-integrations';
import PokemonGenerator from '../../../utils/pokemonGenerator.js';

describe('Owlbear integration catalog', () => {
  it('retains the Turn Raider setting when creating a blank sheet', () => {
    expect(PokemonGenerator.generateBlankPokemon({ owlbearinitiative: 'TurnRaider', owlbeartrackers: 'owltrackers' }).owlbear)
      .toMatchObject({ initiative: 'turnraider', trackers: 'owltrackers' });
  });

  it('keeps configuration labels and badges on the same source of truth', () => {
    expect(integrationLabel('trackers', 'owltrackers')).toBe('Owl Trackers');
    expect(integrationLabel('initiative', 'prettysordid')).toBe('Pretty Sordid');
    expect(integrationLabel('initiative', 'turnraider')).toBe('Turn Raider');
    expect(integrationLabel('diceRoller', 'justdices')).toBe('JustDices');
    expect(OWLBEAR_INTEGRATIONS.diceRoller.options[1].label).toBe(integrationLabel('diceRoller', 'justdices'));
  });

  it('keeps empty integrations generic and inactive', () => {
    expect(integrationLabel('diceRoller', 'none')).toBe('Dice Roller');
    expect(integrationActive('none')).toBe(false);
    expect(integrationActive('justdices')).toBe(true);
  });
});
