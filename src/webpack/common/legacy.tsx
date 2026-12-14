/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Legacy compatibility shims for the pre-migration `@webpack/common` API.
 *
 * The "migration to new components" update removed `Button`, `Forms`, `Text` and
 * `Switch` from `@webpack/common` (and `HeadingSecondary`/`HeadingTertiary` from
 * `@components/Heading`). Lots of userplugins still import these, so we provide
 * thin wrappers around the new components that accept the legacy props.
 */

import type { ReactNode } from "react";

import { Button as NewButton, type ButtonSize, type ButtonVariant } from "@components/Button";
import { Divider } from "@components/Divider";
import { Heading } from "@components/Heading";
import { Switch } from "@components/Switch";
import { Text as NewText, type TextSize, type TextWeight } from "@components/Text";

/** Loose prop type for legacy components */
type LegacyProps = { [key: string]: any };

/* ------------------------------- Button ------------------------------- */

export const ButtonColors = {
    PRIMARY: "primary",
    BRAND: "primary",
    RED: "dangerPrimary",
    GREEN: "positive",
    LINK: "link",
    TRANSPARENT: "none",
} as const satisfies Record<string, ButtonVariant>;

export const ButtonLooks = {
    FILLED: "filled",
    OUTLINED: "outlined",
    LINK: "link",
} as const;

export const ButtonSizes = {
    TINY: "tiny",
    MINI: "mini",
    SMALL: "small",
    MEDIUM: "medium",
    LARGE: "large",
} as const;

/** Maps legacy size strings (both legacy keys and Button.Sizes.* values) onto the new ButtonSize */
const legacySizeMap: Record<string, ButtonSize> = {
    tiny: "min",
    mini: "xs",
    small: "small",
    medium: "medium",
    large: "medium",
    min: "min",
    xs: "xs",
    smallSize: "small",
    iconOnly: "iconOnly",
};

/** Maps legacy `color`/`look` props onto the new `variant`/`size` props. */
function mapLegacyButtonProps(props: LegacyProps): { variant: ButtonVariant; size: ButtonSize; [key: string]: unknown; } {
    const { color, look, size, ...restProps } = props;

    let variant: ButtonVariant = "primary";
    if (color && color in ButtonColors) {
        variant = ButtonColors[color as keyof typeof ButtonColors];
    }

    switch (look) {
        case "outlined":
            variant = variant.includes("danger") ? "dangerSecondary" : "secondary";
            break;
        case "link":
            variant = variant === "link" ? "link" : "none";
            break;
        default:
            break;
    }

    let mappedSize: ButtonSize = "medium";
    if (size) {
        mappedSize = legacySizeMap[String(size)] ?? "medium";
    }

    return { variant, size: mappedSize, ...restProps };
}

export const Button = Object.assign(
    function LegacyButton(props: LegacyProps): ReactNode {
        return <NewButton {...mapLegacyButtonProps(props)} />;
    },
    {
        Colors: ButtonColors,
        Looks: ButtonLooks,
        Sizes: ButtonSizes,
    }
);

/* -------------------------------- Forms ------------------------------- */

export const Forms = {
    FormSection: ({ children, ...restProps }: LegacyProps): ReactNode => <div {...restProps}>{children}</div>,
    FormTitle: ({ tag, children, ...restProps }: LegacyProps): ReactNode => (
        <Heading tag={tag} {...restProps}>{children}</Heading>
    ),
    FormText: ({ children, ...restProps }: LegacyProps): ReactNode => <NewText {...restProps}>{children}</NewText>,
    FormDivider: (props: LegacyProps): ReactNode => <Divider {...props} />,
    FormSwitch: ({ value, onChange, ...restProps }: LegacyProps): ReactNode => (
        <Switch checked={!!value} onChange={onChange} {...restProps} />
    ),
};

/* -------------------------------- Text -------------------------------- */

/** Legacy `variant` strings like "text-sm/normal" or "heading-lg/semibold" */
function mapLegacyTextVariant(variant: string | undefined): { size?: TextSize; weight?: TextWeight; } {
    if (!variant) return {};

    const [, size, weight] = /^\w+-(\w+)\/([\w-]+)$/.exec(variant) ?? [];
    if (!size) return {};

    return { size: size as TextSize, weight: weight as TextWeight };
}

export function Text({ variant, ...restProps }: LegacyProps): ReactNode {
    return <NewText {...mapLegacyTextVariant(variant)} {...restProps} />;
}

/* ------------------------------- Switch ------------------------------- */

export { Switch };
