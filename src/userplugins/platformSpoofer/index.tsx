/*
 * PlatformSpoofer v2 - User Plugin
 * Spoof what platform or device you're on
 *
 * Fixed version: flexible properties match that anchors on identify
 * payload fields (presence/compress/clientState/capabilities) instead
 * of the brittle "GatewaySocket" prefix, which Discord changes often.
 */

import { definePluginSettings } from "@api/Settings";
import { Notice } from "@components/Notice";
import definePlugin, { OptionType } from "@utils/types";
import { UserStore } from "@webpack/common";

const settings = definePluginSettings({
    platform: {
        type: OptionType.SELECT,
        description: "What platform to pretend you're on.",
        restartNeeded: true,
        options: [
            {
                label: "Desktop",
                value: "desktop",
                default: true,
            },
            {
                label: "Web",
                value: "web",
            },
            {
                label: "Android",
                value: "android"
            },
            {
                label: "iOS",
                value: "ios"
            },
            {
                label: "Xbox",
                value: "xbox",
            },
            {
                label: "Playstation",
                value: "playstation",
            },
            {
                label: "VR",
                value: "vr",
            },
        ]
    }
});

export default definePlugin({
    name: "PlatformSpoofer v2",
    description: "Spoof what platform or device you're on (fixed v2 patch)",
    tags: ["Utility"],
    authors: [{ name: "coinb", id: 0n }],
    settingsAboutComponent: () => (
        <Notice.Warning>
            We can't guarantee this plugin won't get you warned or banned. Choosing Xbox/Playstation/VR may make your client an outdated version.
        </Notice.Warning>
    ),
    settings: settings,
    patches: [
        {
            find: "_doIdentify(){",
            replacement: [
                {
                    match: /window\._ws=null,null!=\i/,
                    replace: "false",
                    noWarn: true
                },
                {
                    match: /(properties:)(\i)(?=,\s*(?:presence|compress|clientState|capabilities)\b)/,
                    replace: "$1{...$2,...$self.getPlatform(true)}",
                    noWarn: true
                },
            ]
        }
    ],
    getPlatform(bypass, userId?: any) {
        const platform = settings.store.platform ?? "desktop";

        if (bypass || userId === UserStore.getCurrentUser().id) {
            switch (platform) {
                case "desktop":
                    return { browser: "Discord Client" };
                case "web":
                    return { browser: "Discord Web" };
                case "ios":
                    return { browser: "Discord iOS" };
                case "android":
                    return { browser: "Discord Android" };
                case "xbox":
                    return { browser: "Discord Embedded" };
                case "playstation":
                    return { browser: "Discord Embedded" };
                case "vr":
                    return { os: "android", browser: "Discord VR", device: "Discord VR" };
                default:
                    return null;
            }
        }

        return null;
    }
});
