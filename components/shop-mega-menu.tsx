"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import {
  memo,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";

type ShopMegaMenuProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const shopGroups = [
  {
    title: "Collections 01–04",
    index: "01",
    links: [
      { href: "/collections/turkish-treasure", label: "Turkish Treasure" },
      { href: "/collections/swarna-mohini", label: "Swarna Mohini" },
      { href: "/collections/mangalam", label: "Mangalam" },
      { href: "/collections/bridal-edit", label: "Bridal Edit" },
    ],
  },
  {
    title: "Collections 05–08",
    index: "02",
    links: [
      { href: "/collections/diamond-love", label: "Diamond Love" },
      { href: "/collections/kundan-glory", label: "Kundan Glory" },
      { href: "/collections/daily-bling", label: "Daily Bling" },
      { href: "/collections/luxe-gents", label: "Luxe Gents" },
    ],
  },
  {
    title: "Shop by jewellery",
    index: "03",
    links: [
      { href: "/shop?productType=ring", label: "Rings" },
      { href: "/shop?productType=earring", label: "Earrings & jhumkas" },
      { href: "/shop?productType=necklace", label: "Necklaces" },
      { href: "/shop?productType=bangle", label: "Bangles & bracelets" },
    ],
  },
  {
    title: "House edits",
    index: "04",
    links: [
      { href: "/shop?sort=newest", label: "New arrivals" },
      { href: "/collections/bridal-edit", label: "Bridal" },
      { href: "/collections/luxe-gents", label: "Men" },
      { href: "/shop", label: "All jewellery" },
    ],
  },
] as const;

const menuId = "desktop-shop-mega-menu";
const triggerId = "desktop-shop-mega-trigger";

export const ShopMegaMenu = memo(function ShopMegaMenu({
  open,
  onOpenChange,
}: ShopMegaMenuProps) {
  const pathname = usePathname();
  const shopActive =
    pathname === "/shop" || pathname.startsWith("/collections/");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current === null) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  const closeMenu = useCallback(() => {
    clearCloseTimer();
    onOpenChange(false);
  }, [clearCloseTimer, onOpenChange]);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      onOpenChange(false);
      closeTimerRef.current = null;
    }, 160);
  }, [clearCloseTimer, onOpenChange]);

  const focusMenuLink = useCallback((position: "first" | "last") => {
    window.requestAnimationFrame(() => {
      const links = Array.from(
        rootRef.current?.querySelectorAll<HTMLAnchorElement>(
          "[data-shop-mega-link]",
        ) ?? [],
      );
      const target = position === "first" ? links[0] : links.at(-1);
      target?.focus();
    });
  }, []);

  useEffect(() => {
    closeMenu();
  }, [pathname, closeMenu]);

  useEffect(() => {
    if (!open) return;

    const handleOutsidePointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      ) {
        closeMenu();
      }
    };
    const handleResize = () => {
      if (window.matchMedia("(max-width: 960px)").matches) closeMenu();
    };

    document.addEventListener("pointerdown", handleOutsidePointer);
    window.addEventListener("resize", handleResize, { passive: true });

    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointer);
      window.removeEventListener("resize", handleResize);
    };
  }, [closeMenu, open]);

  useEffect(
    () => () => {
      clearCloseTimer();
    },
    [clearCloseTimer],
  );

  const handleRootKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu();
      triggerRef.current?.focus();
    }
  };

  const handleTriggerKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      clearCloseTimer();
      onOpenChange(true);
      focusMenuLink(event.key === "ArrowDown" ? "first" : "last");
    }
  };

  const handlePointerEnter = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    clearCloseTimer();
    onOpenChange(true);
  };

  const handlePointerLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    scheduleClose();
  };

  const handleBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return;
    }
    closeMenu();
  };

  return (
    <div
      ref={rootRef}
      className="shop-mega-menu"
      data-shop-mega-menu=""
      data-state={open ? "open" : "closed"}
      onKeyDown={handleRootKeyDown}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onFocusCapture={clearCloseTimer}
      onBlurCapture={handleBlur}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        className="shop-mega-menu-trigger"
        data-state={open ? "open" : "closed"}
        data-active={shopActive ? "true" : "false"}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          clearCloseTimer();
          onOpenChange(!open);
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <span>Shop</span>
        <ChevronDown
          className="shop-mega-menu-trigger-icon"
          aria-hidden="true"
          size={14}
          strokeWidth={1.6}
        />
      </button>

      <div
        id={menuId}
        className="shop-mega-menu-panel"
        data-shop-mega-panel=""
        data-state={open ? "open" : "closed"}
        aria-labelledby={triggerId}
        hidden={!open}
      >
        <div className="shop-mega-menu-surface">
          <div className="shop-mega-menu-heading">
            <p>Eight collections / 62 demo pieces</p>
            <Link
              href="/shop"
              data-shop-mega-link=""
              onClick={closeMenu}
            >
              Explore everything
              <ArrowUpRight aria-hidden="true" size={15} strokeWidth={1.5} />
            </Link>
          </div>

          <nav
            className="shop-mega-menu-groups"
            aria-label="Jewellery departments"
          >
            {shopGroups.map((group) => (
              <section
                className="shop-mega-menu-group"
                aria-labelledby={`shop-mega-${group.index}`}
                key={group.title}
              >
                <header className="shop-mega-menu-group-heading">
                  <span aria-hidden="true">{group.index}</span>
                  <h2 id={`shop-mega-${group.index}`}>{group.title}</h2>
                </header>
                <ul>
                  {group.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        data-shop-mega-link=""
                        onClick={closeMenu}
                      >
                        <span>{link.label}</span>
                        <ArrowUpRight
                          aria-hidden="true"
                          size={13}
                          strokeWidth={1.5}
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </nav>

          <Link
            className="shop-mega-menu-editorial"
            href="/collections/kundan-glory"
            data-shop-mega-link=""
            onClick={closeMenu}
          >
            <span className="shop-mega-menu-editorial-media">
              <img
                src="/images/sunaar/products/sun-046-full.webp"
                alt="Green kundan necklace set from Kundan Glory"
                loading="lazy"
                fetchPriority="low"
                decoding="async"
              />
              <span>Collection study 07</span>
            </span>
            <span className="shop-mega-menu-editorial-copy">
              <small>Heritage, illuminated</small>
              <strong>Kundan Glory</strong>
              <span>
                Published Sunaar imagery, presented with clearly synthetic demo specifications.
              </span>
              <i>
                Discover the collection
                <ArrowUpRight
                  aria-hidden="true"
                  size={14}
                  strokeWidth={1.5}
                />
              </i>
            </span>
          </Link>
        </div>
      </div>
    </div>
  );
});
