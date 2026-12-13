import { OWL_TRACKERS_HIDDEN_METADATA_KEY, OWL_TRACKERS_METADATA_KEY, PTU_TOKEN_METADATA_KEY, TURN_RAIDER_METADATA_KEY } from './constants.js';

function turnRaiderTrackerLinks(trackers, enabled) {
    const trackerPath = (name, field) => {
        const tracker = Array.isArray(trackers) ? trackers.find(entry => String(entry?.name || '').toLowerCase() === name.toLowerCase()) : null;
        return enabled ? [OWL_TRACKERS_METADATA_KEY, { match: 'name', value: tracker?.name || name }, field] : null;
    };
    return {
        hpKey: trackerPath('HP', 'value'),
        hpMaxKey: trackerPath('HP', 'max'),
        shieldKey: trackerPath('Temp HP', 'value')
    };
}

function getFiniteNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function getPokemonInitiative(pokemon) {
    return getFiniteNumber(pokemon?.initiative) ?? getFiniteNumber(pokemon?.speed) ?? 0;
}

function updateTurnRaiderInitiative(value, initiative) {
    const current = value || {};
    const turns = Array.isArray(current.turns) ? current.turns : [];
    return {
        ...current,
        turns: turns.length > 0
            ? turns.map((turn, index) => index === 0 ? { ...turn, initiative } : turn)
            : [{ id: crypto.randomUUID(), initiative }]
    };
}

function createTempHpTracker(value) {
    return {
        id: `${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        variant: 'value',
        color: 3,
        value,
        name: 'Temp HP'
    };
}

function getOwlTrackerState(item) {
    const trackers = item?.metadata?.[OWL_TRACKERS_METADATA_KEY];
    if (!Array.isArray(trackers)) return null;

    const hpTracker = trackers.find(tracker => String(tracker?.name || '').toLowerCase() === 'hp');
    const injuriesTracker = trackers.find(tracker => String(tracker?.name || '').toLowerCase() === 'injuries');
    const tempHpTracker = trackers.find(tracker => String(tracker?.name || '').toLowerCase() === 'temp hp');
    const hpValue = getFiniteNumber(hpTracker?.value);
    const hpMax = getFiniteNumber(hpTracker?.max);
    const injuries = getFiniteNumber(injuriesTracker?.value);
    const tempHp = getFiniteNumber(tempHpTracker?.value);

    return {
        hp: hpValue === null && hpMax === null ? null : { value: hpValue, max: hpMax },
        injuries: injuries === null ? null : Math.max(0, Math.trunc(injuries)),
        tempHp: tempHp === null ? null : Math.max(0, Math.trunc(tempHp))
    };
}

export function createTokenService({ OBR, buildImage, owlbearReady }) {
    const trackedTokenWindows = new Map();
    const trackedTokenStates = new Map();
    const managedTokenIds = new Set();

    function serializeToken(item) {
        return item ? {
            id: item.id,
            name: String(item.name || ''),
            visible: Boolean(item.visible),
            createdUserId: String(item.createdUserId || ''),
            owlTrackers: getOwlTrackerState(item)
        } : null;
    }

    function registerTrackedToken(tokenId, targetWindow) {
        if (!tokenId || !targetWindow) return;
        if (!trackedTokenWindows.has(tokenId)) trackedTokenWindows.set(tokenId, new Set());
        trackedTokenWindows.get(tokenId).add(targetWindow);
    }

    function unregisterTrackedWindow(targetWindow) {
        if (!targetWindow) return;
        trackedTokenWindows.forEach((windows, tokenId) => {
            windows.delete(targetWindow);
            if (windows.size === 0) {
                trackedTokenWindows.delete(tokenId);
                trackedTokenStates.delete(tokenId);
            }
        });
    }

    function tokenStateFingerprint(item) {
        return JSON.stringify(serializeToken(item));
    }

    function rememberTokenState(tokenId, item) {
        trackedTokenStates.set(tokenId, tokenStateFingerprint(item));
    }

    function postTokenState(targetWindow, tokenId, item) {
        targetWindow?.postMessage({
            type: 'ptu-owlbear-token-state',
            tokenId,
            exists: Boolean(item),
            ...(serializeToken(item) || {
                name: null,
                visible: null,
                createdUserId: null,
                owlTrackers: null
            })
        }, window.location.origin);
    }

    function notifyTrackedTokenStates(items) {
        if (trackedTokenWindows.size === 0) return;
        const itemsById = new Map();
        for (const item of items) {
            if (trackedTokenWindows.has(item.id)) itemsById.set(item.id, item);
            if (itemsById.size === trackedTokenWindows.size) break;
        }
        trackedTokenWindows.forEach((windows, tokenId) => {
            const item = itemsById.get(tokenId);
            const fingerprint = tokenStateFingerprint(item);
            if (trackedTokenStates.get(tokenId) === fingerprint) return;
            trackedTokenStates.set(tokenId, fingerprint);
            windows.forEach(targetWindow => postTokenState(targetWindow, tokenId, item));
        });
    }

    async function requireOwlbearScene() {
        const ready = await owlbearReady;
        if (!ready) throw new Error('Owlbear Rodeo is not available.');
        if (!await OBR.scene.isReady()) throw new Error('No Owlbear scene is currently ready.');
    }

    async function getViewportCenter() {
        const [width, height] = await Promise.all([
            OBR.viewport.getWidth(),
            OBR.viewport.getHeight()
        ]);
        return OBR.viewport.inverseTransformPoint({ x: width / 2, y: height / 2 });
    }

    async function getPlayerRole(playerId) {
        if (!playerId || playerId === OBR.player.id) return OBR.player.getRole();
        const player = (await OBR.party.getPlayers()).find(candidate => candidate.id === playerId);
        if (!player) throw new Error('The selected player is no longer in the room.');
        return player.role;
    }

    function metadataForOwner(metadata, ownerRole) {
        if (!Array.isArray(metadata?.[OWL_TRACKERS_METADATA_KEY])) return metadata || {};
        return {
            ...(metadata || {}),
            [OWL_TRACKERS_HIDDEN_METADATA_KEY]: ownerRole === 'GM'
        };
    }

    function buildSceneToken(source, position) {
        const builder = buildImage(source.image, source.grid)
            .id(source.id)
            .name(source.name)
            .position(position)
            .rotation(source.rotation || 0)
            .scale(source.scale || { x: 1, y: 1 })
            .visible(source.visible !== false)
            .locked(Boolean(source.locked))
            .metadata(source.metadata || {})
            .layer(source.layer || 'CHARACTER');

        if (source.text) builder.text(source.text);
        if (source.textItemType) builder.textItemType(source.textItemType);
        if (source.createdUserId) builder.createdUserId(source.createdUserId);
        return builder.build();
    }

    async function insertSceneToken(source, targetWindow) {
        await requireOwlbearScene();
        if (!source?.id || !source.image || !source.grid) throw new Error('The token data is incomplete.');

        const existing = await OBR.scene.items.getItems([source.id]);
        if (existing.length > 0) {
            managedTokenIds.add(source.id);
            registerTrackedToken(source.id, targetWindow);
            rememberTokenState(source.id, existing[0]);
            return existing[0];
        }

        const position = await getViewportCenter();
        const ownerRole = await getPlayerRole(String(source.createdUserId || ''));
        const token = buildSceneToken({
            ...source,
            metadata: metadataForOwner({
                ...(source.metadata || {}),
                [PTU_TOKEN_METADATA_KEY]: true
            }, ownerRole)
        }, position);
        await OBR.scene.items.addItems([token]);

        const [inserted] = await OBR.scene.items.getItems([token.id]);
        if (!inserted) throw new Error('Owlbear did not confirm the inserted token.');
        managedTokenIds.add(inserted.id);
        registerTrackedToken(inserted.id, targetWindow);
        rememberTokenState(inserted.id, inserted);
        return inserted;
    }

    async function getSceneToken(tokenId, targetWindow) {
        await requireOwlbearScene();
        registerTrackedToken(tokenId, targetWindow);
        const [item] = await OBR.scene.items.getItems([tokenId]);
        if (item) managedTokenIds.add(tokenId);
        rememberTokenState(tokenId, item);
        return item || null;
    }

    async function focusSceneToken(tokenId, targetWindow) {
        const item = await getSceneToken(tokenId, targetWindow);
        if (!item) throw new Error('The linked token no longer exists in this scene.');

        const [bounds, viewportPosition, viewportWidth, viewportHeight] = await Promise.all([
            OBR.scene.items.getItemBounds([tokenId]),
            OBR.viewport.getPosition(),
            OBR.viewport.getWidth(),
            OBR.viewport.getHeight()
        ]);
        const tokenScreenPosition = await OBR.viewport.transformPoint(bounds.center);
        await OBR.viewport.setPosition({
            x: viewportPosition.x + (viewportWidth / 2) - tokenScreenPosition.x,
            y: viewportPosition.y + (viewportHeight / 2) - tokenScreenPosition.y
        });
        await OBR.player.select([tokenId], true);
        return item;
    }

    async function setSceneTokenVisibility(tokenId, visible, targetWindow) {
        const existing = await getSceneToken(tokenId, targetWindow);
        if (!existing) throw new Error('The linked token no longer exists in this scene.');
        if (existing.visible === Boolean(visible)) return existing;

        await OBR.scene.items.updateItems([tokenId], items => {
            items.forEach(item => {
                item.visible = Boolean(visible);
            });
        });

        const [updated] = await OBR.scene.items.getItems([tokenId]);
        if (!updated) throw new Error('The linked token could not be read after updating it.');
        return updated;
    }

    async function setSceneTokenOwner(tokenId, createdUserId, targetWindow) {
        const existing = await getSceneToken(tokenId, targetWindow);
        if (!existing) throw new Error('The linked token no longer exists in this scene.');

        const ownerRole = await getPlayerRole(createdUserId);
        if (existing.createdUserId === createdUserId &&
            (!Array.isArray(existing.metadata?.[OWL_TRACKERS_METADATA_KEY]) ||
                existing.metadata?.[OWL_TRACKERS_HIDDEN_METADATA_KEY] === (ownerRole === 'GM'))) return existing;

        await OBR.scene.items.updateItems([tokenId], items => {
            items.forEach(item => {
                item.createdUserId = createdUserId;
                if (Array.isArray(item.metadata?.[OWL_TRACKERS_METADATA_KEY])) {
                    item.metadata = metadataForOwner(item.metadata, ownerRole);
                }
            });
        });

        const [updated] = await OBR.scene.items.getItems([tokenId]);
        if (!updated) throw new Error('The linked token could not be read after changing its owner.');
        return updated;
    }

    async function setSceneTokenIntegrations(pokemon, targetWindow) {
        const tokenId = String(pokemon?.owlbear?.tokenId || '').trim();
        const existing = await getSceneToken(tokenId, targetWindow);
        if (!existing) throw new Error('The linked token no longer exists in this scene.');
        const ownerRole = await getPlayerRole(String(existing.createdUserId || ''));
        const initiativeKey = 'com.pretty-initiative/metadata';
        const desiredInitiative = getPokemonInitiative(pokemon);
        const metadata = existing.metadata || {};
        const trackers = metadata[OWL_TRACKERS_METADATA_KEY];
        const trackerNames = Array.isArray(trackers) ? trackers.map(tracker => String(tracker?.name || '').toLowerCase()) : [];
        const trackersMatch = pokemon.owlbear.trackers === 'owltrackers'
            ? Array.isArray(trackers) && ['hp', 'injuries', 'temp hp'].every(name => trackerNames.includes(name)) &&
                metadata[OWL_TRACKERS_HIDDEN_METADATA_KEY] === (ownerRole === 'GM')
            : !(OWL_TRACKERS_METADATA_KEY in metadata) && !(OWL_TRACKERS_HIDDEN_METADATA_KEY in metadata);
        const initiativeMatches = pokemon.owlbear.initiative === 'prettysordid'
            ? Boolean(metadata[initiativeKey]) && getFiniteNumber(metadata[initiativeKey].count) === desiredInitiative
            : !(initiativeKey in metadata);
        const turnRaider = metadata[TURN_RAIDER_METADATA_KEY];
        const turnRaiderLinks = turnRaiderTrackerLinks(trackers, pokemon.owlbear.trackers === 'owltrackers');
        const turnRaiderMatches = pokemon.owlbear.initiative === 'turnraider'
            ? Array.isArray(turnRaider?.turns) && getFiniteNumber(turnRaider.turns[0]?.initiative) === desiredInitiative &&
                Object.entries(turnRaiderLinks).every(([key, path]) => JSON.stringify(turnRaider[key]) === JSON.stringify(path))
            : !(TURN_RAIDER_METADATA_KEY in metadata);
        if (trackersMatch && initiativeMatches && turnRaiderMatches) return existing;
        await OBR.scene.items.updateItems([tokenId], items => {
            items.forEach(item => {
                const metadata = item.metadata || (item.metadata = {});
                if (pokemon.owlbear.trackers === 'owltrackers') {
                    const trackers = Array.isArray(metadata[OWL_TRACKERS_METADATA_KEY]) ? [...metadata[OWL_TRACKERS_METADATA_KEY]] : [];
                    const defaults = [
                        { id: crypto.randomUUID(), name: 'HP', variant: 'value-max', color: 2, value: pokemon.hitPoints, max: pokemon.hitPointsMax },
                        { id: crypto.randomUUID(), name: 'Injuries', variant: 'counter', color: 2, inlineMath: true, value: pokemon.injuries },
                        createTempHpTracker(Math.max(0, Math.trunc(Number(pokemon.tempHitPoints) || 0)))
                    ];
                    for (const tracker of defaults) {
                        if (!trackers.some(current => String(current.name || '').toLowerCase() === tracker.name.toLowerCase())) trackers.push(tracker);
                    }
                    metadata[OWL_TRACKERS_METADATA_KEY] = trackers;
                    metadata[OWL_TRACKERS_HIDDEN_METADATA_KEY] = ownerRole === 'GM';
                } else {
                    delete metadata[OWL_TRACKERS_METADATA_KEY];
                    delete metadata[OWL_TRACKERS_HIDDEN_METADATA_KEY];
                }
                if (pokemon.owlbear.initiative === 'prettysordid') {
                    const current = metadata[initiativeKey];
                    if (current && typeof current === 'object' && typeof current.active === 'boolean') {
                        current.count = String(desiredInitiative);
                    } else {
                        metadata[initiativeKey] = { count: String(desiredInitiative), active: false, group: 1 };
                    }
                } else delete metadata[initiativeKey];
                if (pokemon.owlbear.initiative === 'turnraider') {
                    metadata[TURN_RAIDER_METADATA_KEY] = {
                        isCurrent: false,
                        ...updateTurnRaiderInitiative(metadata[TURN_RAIDER_METADATA_KEY], desiredInitiative),
                        ...turnRaiderTrackerLinks(metadata[OWL_TRACKERS_METADATA_KEY], pokemon.owlbear.trackers === 'owltrackers')
                    };
                } else delete metadata[TURN_RAIDER_METADATA_KEY];
            });
        });
        const [updated] = await OBR.scene.items.getItems([tokenId]);
        return updated || null;
    }

    async function ensurePlayerOwnedOwlTrackersVisibility(playerOrPlayers) {
        const players = (Array.isArray(playerOrPlayers) ? playerOrPlayers : [playerOrPlayers])
            .filter(player => player?.id);
        if (players.length === 0) return;

        // Role updates also arrive while the room has no scene or is loading one.
        if (!await owlbearReady || !await OBR.scene.isReady()) return;
        const hiddenByPlayerId = new Map(players.map(player => [player.id, player.role === 'GM']));
        const items = await OBR.scene.items.getItems(item => (
            hiddenByPlayerId.has(item.createdUserId) &&
            (item.metadata?.[PTU_TOKEN_METADATA_KEY] === true || managedTokenIds.has(item.id)) &&
            Array.isArray(item.metadata?.[OWL_TRACKERS_METADATA_KEY]) &&
            item.metadata?.[OWL_TRACKERS_HIDDEN_METADATA_KEY] !== hiddenByPlayerId.get(item.createdUserId)
        ));
        if (items.length === 0) return;

        await OBR.scene.items.updateItems(items.map(item => item.id), ownedItems => {
            ownedItems.forEach(item => {
                item.metadata = {
                    ...(item.metadata || {}),
                    [OWL_TRACKERS_HIDDEN_METADATA_KEY]: hiddenByPlayerId.get(item.createdUserId)
                };
            });
        });
    }

    async function syncPokemonToSceneToken(pokemon) {
        const tokenId = String(pokemon?.owlbear?.tokenId || '').trim();
        if (!tokenId) return;

        await requireOwlbearScene();
        const [existing] = await OBR.scene.items.getItems([tokenId]);
        if (!existing) return;

        const desiredName = (pokemon.shiny ? '✨ ' : '') + (String(pokemon.nickname || '').trim() || String(pokemon.name || 'Pokémon'));
        const trackersEnabled = pokemon.owlbear?.trackers === 'owltrackers';
        const trackers = existing.metadata?.[OWL_TRACKERS_METADATA_KEY];
        const hpTracker = Array.isArray(trackers)
            ? trackers.find(tracker => String(tracker?.name || '').toLowerCase() === 'hp')
            : null;
        const injuriesTracker = Array.isArray(trackers)
            ? trackers.find(tracker => String(tracker?.name || '').toLowerCase() === 'injuries')
            : null;
        const tempHpTracker = Array.isArray(trackers)
            ? trackers.find(tracker => String(tracker?.name || '').toLowerCase() === 'temp hp')
            : null;
        const desiredHp = getFiniteNumber(pokemon.hitPoints);
        const desiredHpMax = getFiniteNumber(pokemon.hitPointsMax);
        const desiredInjuries = Math.max(0, Math.trunc(getFiniteNumber(pokemon.captureState?.standardCounts?.injuries) || 0));
        const desiredTempHp = Math.max(0, Math.trunc(getFiniteNumber(pokemon.tempHitPoints) || 0));
        const desiredInitiative = getPokemonInitiative(pokemon);
        const initiativeIntegration = String(pokemon.owlbear?.initiative || 'none').toLowerCase();
        const prettyInitiativeKey = 'com.pretty-initiative/metadata';
        const prettyInitiative = existing.metadata?.[prettyInitiativeKey];
        const turnRaider = existing.metadata?.[TURN_RAIDER_METADATA_KEY];
        const desiredImageUrl = String(pokemon.imageUrl || '').trim();
        const nameChanged = existing.name !== desiredName || (existing.text?.plainText !== undefined && existing.text.plainText !== desiredName);
        const imageChanged = Boolean(desiredImageUrl && existing.image?.url !== desiredImageUrl);
        const hpChanged = trackersEnabled && hpTracker && (
            (desiredHp !== null && Number(hpTracker.value) !== desiredHp) ||
            (desiredHpMax !== null && Number(hpTracker.max) !== desiredHpMax)
        );
        const injuriesChanged = trackersEnabled && injuriesTracker && Number(injuriesTracker.value) !== desiredInjuries;
        const tempHpChanged = trackersEnabled && Array.isArray(trackers) && (!tempHpTracker || Number(tempHpTracker.value) !== desiredTempHp);
        const prettyInitiativeChanged = initiativeIntegration === 'prettysordid' && getFiniteNumber(prettyInitiative?.count) !== desiredInitiative;
        const turnRaiderInitiativeChanged = initiativeIntegration === 'turnraider' && getFiniteNumber(turnRaider?.turns?.[0]?.initiative) !== desiredInitiative;
        if (!nameChanged && !imageChanged && !hpChanged && !injuriesChanged && !tempHpChanged && !prettyInitiativeChanged && !turnRaiderInitiativeChanged) {
            rememberTokenState(tokenId, existing);
            return existing;
        }

        await OBR.scene.items.updateItems([tokenId], items => {
            items.forEach(item => {
                if (item.name !== desiredName) item.name = desiredName;
                if (item.text?.plainText !== undefined && item.text.plainText !== desiredName) {
                    item.text.plainText = desiredName;
                }
                if (desiredImageUrl && item.image?.url !== desiredImageUrl) {
                    // Owlbear hands updateItems an Immer draft. Mutate the image
                    // content in place so its SDK-managed dimensions/MIME stay intact.
                    item.image.url = desiredImageUrl;
                }

                const metadata = item.metadata || (item.metadata = {});
                if (trackersEnabled && (hpChanged || injuriesChanged || tempHpChanged)) {
                    const itemTrackers = metadata[OWL_TRACKERS_METADATA_KEY];
                    if (Array.isArray(itemTrackers)) {
                        const updatedTrackers = itemTrackers.map(tracker => {
                            const name = String(tracker?.name || '').toLowerCase();
                            if (name === 'hp') return {
                                ...tracker,
                                ...(desiredHp !== null ? { value: desiredHp } : {}),
                                ...(desiredHpMax !== null ? { max: desiredHpMax } : {})
                            };
                            if (name === 'injuries') return { ...tracker, value: desiredInjuries };
                            if (name === 'temp hp') return { ...tracker, value: desiredTempHp };
                            return tracker;
                        });
                        if (!tempHpTracker) updatedTrackers.push(createTempHpTracker(desiredTempHp));
                        metadata[OWL_TRACKERS_METADATA_KEY] = updatedTrackers;
                    }
                }
                if (prettyInitiativeChanged) {
                    const current = metadata[prettyInitiativeKey];
                    if (current && typeof current === 'object' && typeof current.active === 'boolean') {
                        // Pretty Sordid updates this nested draft field directly. Using
                        // the same mutation guarantees its items.onChange subscriber fires.
                        current.count = String(desiredInitiative);
                    } else {
                        metadata[prettyInitiativeKey] = { count: String(desiredInitiative), active: false, group: 1 };
                    }
                }
                if (turnRaiderInitiativeChanged) {
                    metadata[TURN_RAIDER_METADATA_KEY] = updateTurnRaiderInitiative(metadata[TURN_RAIDER_METADATA_KEY], desiredInitiative);
                }
            });
        });
        const [updated] = await OBR.scene.items.getItems([tokenId]);
        return updated || existing;
    }

    return {
        insertSceneToken,
        getSceneToken,
        focusSceneToken,
        setSceneTokenVisibility,
        setSceneTokenOwner,
        setSceneTokenIntegrations,
        ensurePlayerOwnedOwlTrackersVisibility,
        syncPokemonToSceneToken,
        notifyTrackedTokenStates,
        unregisterTrackedWindow,
        serializeToken
    };
}
