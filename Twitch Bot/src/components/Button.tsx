/* Nach Admin Dashboard/src/components/Button.tsx. */
import type { ButtonHTMLAttributes, JSX, ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon, type IconName } from "./Icon";
import styles from "./Button.module.scss";

export type ButtonVariant = "primary" | "outline" | "ghost" | "danger";

interface IShared {
    readonly children: ReactNode;
    readonly variant?: ButtonVariant;
    readonly size?: "sm" | "md";
    /** Symbol vor dem Text, Name aus Icon.tsx. */
    readonly icon?: IconName;
}

export interface IButtonProps extends IShared, Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
    /** Zeigt, dass gearbeitet wird, und verhindert den zweiten Klick. */
    readonly busy?: boolean;
}

function classes(variant: ButtonVariant, size: "sm" | "md", extra?: string): string {
    return [styles.button, styles[variant], styles[size], extra].filter(Boolean).join(" ");
}

export function Button({
    children,
    variant = "outline",
    size = "md",
    icon,
    busy = false,
    className,
    type = "button",
    disabled,
    ...rest
}: IButtonProps): JSX.Element {
    return (
        <button
            type={type}
            className={classes(variant, size, className)}
            disabled={disabled === true || busy}
            aria-busy={busy || undefined}
            {...rest}
        >
            {busy ? <span className={styles.spinner} aria-hidden="true" /> : icon !== undefined && <Icon name={icon} size={16} />}
            <span className={styles.label}>{children}</span>
        </button>
    );
}

export interface ILinkButtonProps extends IShared {
    readonly href: string;
}

/** Sieht aus wie ein Knopf, ist aber ein echter Link. Eigene Seiten wechselt der Router, alles unter /api lädt der Browser (Anmeldung). */
export function LinkButton({ children, variant = "outline", size = "md", icon, href }: ILinkButtonProps): JSX.Element {
    const content = (
        <>
            {icon !== undefined && <Icon name={icon} size={16} />}
            <span className={styles.label}>{children}</span>
        </>
    );

    if (href.startsWith("/") && !href.startsWith("/api/")) {
        return (
            <Link to={href} className={classes(variant, size)}>
                {content}
            </Link>
        );
    }

    return (
        <a href={href} className={classes(variant, size)}>
            {content}
        </a>
    );
}
