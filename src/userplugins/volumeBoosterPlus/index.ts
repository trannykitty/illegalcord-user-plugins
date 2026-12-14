/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { makeRange, OptionType } from "@utils/types";

const settings = definePluginSettings({
    multiplier: {
        description: "Volume Multiplier (raise this, then raise the user's volume slider)",
        type: OptionType.SLIDER,
        markers: makeRange(1, 30, 1),
        default: 2,
        stickToMarkers: false,
    },
    limiter: {
        description: "Limiter (prevents harsh clipping/distortion when boosting loud audio)",
        type: OptionType.BOOLEAN,
        default: true,
    }
});

interface StreamData {
    audioContext: AudioContext,
    audioElement: HTMLAudioElement,
    emitter: any,
    // added by this plugin
    gainNode?: GainNode,
    compressorNode?: DynamicsCompressorNode,
    id: string,
    levelNode: AudioWorkletNode,
    sinkId: string | "default",
    stream: MediaStream,
    streamSourceNode?: MediaStreamAudioSourceNode,
    videoStreamId: string,
    _mute: boolean,
    _speakingFlags: number,
    _volume: number;
}

export default definePlugin({
    name: "VolumeBoosterPlus",
    description: "Like VolumeBooster, but with a higher max (up to 10x). Disable the built-in VolumeBooster to avoid conflicts.",
    authors: [{ name: "coinb", id: 0n }],
    settings,

    patches: [
        // Change the max volume for sliders to allow for values above 200
        {
            find: "#{intl::USER_VOLUME}",
            replacement: {
                match: /(?<=maxValue:)\i\.isPlatformEmbedded\?200:100(?=,)/,
                replace: "200*$self.settings.store.multiplier"
            }
        },
        // Change the max volume for sliders to allow for values above 200
        {
            find: "currentVolume:",
            replacement: {
                match: /(?<=maxValue:)\i\.\i\?(\d+?):\d+?(?=,)/,
                replace: (_, higherMaxVolume) => `${higherMaxVolume}*$self.settings.store.multiplier`
            }
        },
        // Patches needed for web/vesktop
        {
            find: "streamSourceNode",
            predicate: () => !IS_DISCORD_DESKTOP,
            group: true,
            replacement: [
                // Remove rounding algorithm
                {
                    match: /Math\.max.{0,30}\)\)/,
                    replace: "arguments[0]"
                },
                // Fix streams not playing audio until you update them
                {
                    match: /\}return"video"/,
                    replace: "this.updateAudioElement();$&"
                },
                // Patch the volume
                {
                    match: /\.volume=this\._volume\/100;/,
                    replace: ".volume=0.00;$self.patchVolume(this);"
                }
            ]
        },
        // Prevent Audio Context Settings sync from trying to sync with values above 200, changing them to 200 before we send to Discord
        {
            find: "AudioContextSettingsMigrated",
            replacement: [
                {
                    match: /(?<=isLocalMute\(\i,\i\),volume:(\i).+?\(0,\i\.\i\)\(\i,\i,\{volume:)\1(?=\}\))/,
                    replace: "$&>200?200:$&"
                },
                {
                    match: /(?<=Object\.entries\(\i\.localMutes\).+?volume:).+?(?=,)/,
                    replace: "$&>200?200:$&"
                },
                {
                    match: /(?<=Object\.entries\(\i\.localVolumes\).+?volume:).+?(?=})/,
                    replace: "$&>200?200:$&"
                }
            ]
        },
        // Prevent the MediaEngineStore from overwriting our LocalVolumes above 200 with the ones the Discord Audio Context Settings sync sends
        {
            find: '="MediaEngineStore",',
            replacement: [
                {
                    match: /(\.settings\.audioContextSettings.+?)(\i\[\i\])=(\i\.volume)(.+?setLocalVolume\(\i,).+?\)/,
                    replace: (_, rest1, localVolume, syncVolume, rest2) => rest1
                        + `(${localVolume}>200?void 0:${localVolume}=${syncVolume})`
                        + rest2
                        + `${localVolume}??${syncVolume})`
                }
            ]
        }
    ],

    patchVolume(data: StreamData) {
        if (data.stream.getAudioTracks().length === 0) return;

        data.streamSourceNode ??= data.audioContext.createMediaStreamSource(data.stream);

        if (!data.gainNode) {
            const gain = data.gainNode = data.audioContext.createGain();
            const compressor = data.compressorNode = data.audioContext.createDynamicsCompressor();
            // Limiter-style settings: catches peaks from boosted volume to reduce harsh clipping
            compressor.threshold.value = -6;
            compressor.knee.value = 6;
            compressor.ratio.value = 16;
            compressor.attack.value = 0.003;
            compressor.release.value = 0.2;

            data.streamSourceNode.connect(gain);
            gain.connect(compressor);
            compressor.connect(data.audioContext.destination);
        }

        // @ts-expect-error
        if (data.sinkId != null && data.sinkId !== data.audioContext.sinkId && "setSinkId" in AudioContext.prototype) {
            // @ts-expect-error https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId
            data.audioContext.setSinkId(data.sinkId === "default" ? "" : data.sinkId);
        }

        const targetVolume = data._mute ? 0 : data._volume / 100;
        data.gainNode.gain.value = targetVolume;

        // When limiter is disabled, bypass by setting threshold very high (no compression).
        // When enabled, use limiter settings.
        if (data.compressorNode) {
            if (this.settings.store.limiter) {
                data.compressorNode.threshold.value = -6;
                data.compressorNode.knee.value = 6;
                data.compressorNode.ratio.value = 16;
                data.compressorNode.attack.value = 0.003;
                data.compressorNode.release.value = 0.2;
            } else {
                data.compressorNode.threshold.value = 0;
                data.compressorNode.knee.value = 0;
                data.compressorNode.ratio.value = 1;
                data.compressorNode.attack.value = 0;
                data.compressorNode.release.value = 0;
            }
        }
    }
});
