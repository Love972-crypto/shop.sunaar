"use client";

import NextLink from "next/link";
import { usePathname } from "next/navigation";
import {
  Heart,
  Menu,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useStore } from "@/lib/store";
import { sunaarMainSiteUrl } from "@/lib/brand-links";
import { ShopMegaMenu } from "./shop-mega-menu";
import { SunaarBrand } from "./sunaar-brand";

const primaryLinks = [
  { href: "/shop?sort=newest", label: "New" },
  { href: "/shop?productType=ring", label: "Rings" },
  { href: "/shop?productType=earring", label: "Earrings" },
  { href: "/shop?productType=necklace", label: "Necklaces" },
  { href: "/collections/bridal-edit", label: "Bridal" },
  { href: "/collections/luxe-gents", label: "Men" },
  { href: "/stores", label: "Stores" },
];

function Link(props: ComponentProps<typeof NextLink>) {
  // Header links remain permanently in view. Automatic production prefetches
  // can otherwise begin just as a device goes offline and surface a false
  // network error after the app has already handled the attempted navigation.
  return <NextLink prefetch={false} {...props} />;
}

function isCurrentPath(pathname: string, href: string) {
  const target = href.split("?")[0];
  return pathname === target;
}

export function SiteHeader() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [megaMenuOpen, setMegaMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [overHomeHero, setOverHomeHero] = useState(pathname === "/");
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuDialogRef = useRef<HTMLDivElement>(null);
  const menuCloseButtonRef = useRef<HTMLButtonElement>(null);
  const { cartCount, wishlist, hydrated } = useStore();
  const closeMobileMenu = useCallback(() => setMenuOpen(false), []);
  const openMobileMenu = useCallback(() => {
    setMegaMenuOpen(false);
    setMenuOpen(true);
  }, []);

  useEffect(() => {
    let updateFrame: number | null = null;

    const update = () => {
      updateFrame = null;
      setScrolled(window.scrollY > 30);
      const probeX = Math.max(1, Math.min(window.innerWidth - 1, window.innerWidth / 2));
      const probeY = Math.max(1, Math.min(window.innerHeight - 1, window.innerHeight * 0.12, 96));
      let darkSurface = false;

      for (const element of document.elementsFromPoint(probeX, probeY)) {
        if (!(element instanceof HTMLElement) || element.closest(".site-header")) {
          continue;
        }

        const themedSurface = element.closest<HTMLElement>(
          "[data-header-theme], .thread-film, .fashion-stage",
        );

        if (!themedSurface) continue;
        darkSurface = themedSurface.dataset.headerTheme !== "light";
        break;
      }

      setOverHomeHero(darkSurface);
    };

    const scheduleUpdate = () => {
      if (updateFrame === null) {
        updateFrame = window.requestAnimationFrame(update);
      }
    };

    scheduleUpdate();
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("touchmove", scheduleUpdate, { passive: true });
    window.addEventListener("touchend", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    window.addEventListener("pageshow", scheduleUpdate);
    window.addEventListener("orientationchange", scheduleUpdate);
    window.visualViewport?.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.visualViewport?.addEventListener("resize", scheduleUpdate, { passive: true });

    return () => {
      if (updateFrame !== null) window.cancelAnimationFrame(updateFrame);
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("touchmove", scheduleUpdate);
      window.removeEventListener("touchend", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("pageshow", scheduleUpdate);
      window.removeEventListener("orientationchange", scheduleUpdate);
      window.visualViewport?.removeEventListener("scroll", scheduleUpdate);
      window.visualViewport?.removeEventListener("resize", scheduleUpdate);
    };
  }, [pathname]);

  useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const dialog = menuDialogRef.current;
    const opener = menuButtonRef.current;
    const focusableSelector = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>(focusableSelector) ?? []).filter(
        (element) => element.getClientRects().length > 0,
      );

    // The close control is always present in the pre-mounted dialog. Focusing its
    // ref directly avoids a first-open layout query and prevents a visible frame
    // where keyboard focus remains behind the modal.
    menuCloseButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobileMenu();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const activeIndex = items.indexOf(document.activeElement as HTMLElement);
      const nextIndex = event.shiftKey
        ? activeIndex <= 0
          ? items.length - 1
          : activeIndex - 1
        : activeIndex < 0 || activeIndex === items.length - 1
          ? 0
          : activeIndex + 1;

      // WebKit can follow the host OS preference and skip links during native
      // Tab traversal. Move focus explicitly so the modal remains a predictable
      // keyboard loop on every declared browser.
      event.preventDefault();
      items[nextIndex]?.focus();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      opener?.focus();
    };
  }, [closeMobileMenu, menuOpen]);

  return (
    <>
      <a className="skip-link" href="#main-content" tabIndex={0}>
        Skip to content
      </a>
      <header
        className={`site-header ${pathname === "/" ? "is-home" : "is-inner"} ${
          scrolled ? "is-scrolled" : ""
        } ${overHomeHero ? "is-over-home-hero" : ""} ${
          megaMenuOpen ? "is-mega-open" : ""
        }`}
        data-mega-menu={megaMenuOpen ? "open" : "closed"}
      >
        <div className="header-inner">
          <button
            ref={menuButtonRef}
            className="icon-button mobile-menu-button"
            type="button"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation"
            onClick={openMobileMenu}
          >
            <Menu aria-hidden="true" size={21} strokeWidth={1.5} />
          </button>

          <Link
            className="wordmark"
            href="/"
            aria-label="Sunaar The Jeweller home"
            aria-current={pathname === "/" ? "page" : undefined}
          >
            <SunaarBrand className="is-header" alt="" />
          </Link>

          <nav className="desktop-nav" aria-label="Primary navigation">
            <ShopMegaMenu
              open={megaMenuOpen}
              onOpenChange={setMegaMenuOpen}
            />
            {primaryLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={
                  pathname !== "/shop" && isCurrentPath(pathname, link.href) ? "page" : undefined
                }
              >
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="header-actions">
            <Link
              className="icon-link"
              href="/search"
              aria-label="Search Sunaar jewellery"
              aria-current={pathname === "/search" ? "page" : undefined}
            >
              <Search aria-hidden="true" size={20} strokeWidth={1.45} />
            </Link>
            <Link
              className="icon-link hide-mobile"
              href="/wishlist"
              aria-label="Wishlist"
              aria-current={pathname === "/wishlist" ? "page" : undefined}
            >
              <Heart aria-hidden="true" size={20} strokeWidth={1.45} />
              {hydrated && wishlist.items.length > 0 && (
                <span className="action-count">{wishlist.items.length}</span>
              )}
            </Link>
            <Link
              className="icon-link"
              href="/cart"
              aria-label={`Demo Bag with ${cartCount} items`}
              aria-current={pathname === "/cart" ? "page" : undefined}
            >
              <ShoppingBag aria-hidden="true" size={20} strokeWidth={1.45} />
              {hydrated && cartCount > 0 && <span className="action-count">{cartCount}</span>}
            </Link>
          </div>
        </div>
      </header>

      <div
        ref={menuDialogRef}
        id="mobile-navigation"
        className={`mobile-menu ${menuOpen ? "is-open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
        aria-hidden={!menuOpen}
        hidden={!menuOpen}
        inert={!menuOpen}
      >
          <div className="mobile-menu-top">
            <Link
              className="wordmark dark-wordmark"
              href="/"
              aria-label="Sunaar The Jeweller home"
              onClick={closeMobileMenu}
            >
              <SunaarBrand className="is-header" alt="" />
            </Link>
            <button
              ref={menuCloseButtonRef}
              className="icon-button"
              type="button"
              aria-label="Close menu"
              onClick={closeMobileMenu}
            >
              <X aria-hidden="true" size={24} strokeWidth={1.4} />
            </button>
          </div>
          <nav className="mobile-nav" aria-label="Mobile navigation">
            <Link
              href="/shop"
              aria-current={pathname === "/shop" ? "page" : undefined}
              onClick={closeMobileMenu}
            >
              Shop all
            </Link>
            {primaryLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={
                  pathname !== "/shop" && isCurrentPath(pathname, link.href)
                    ? "page"
                    : undefined
                }
                onClick={closeMobileMenu}
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="mobile-menu-footer">
            <Link href="/wishlist" onClick={closeMobileMenu}>
              Wishlist
            </Link>
            <Link href="/help" onClick={closeMobileMenu}>
              Help & care
            </Link>
            <a href={sunaarMainSiteUrl} onClick={closeMobileMenu}>
              Sunaar main website
            </a>
            <p>Jewellery, crafted to endure.</p>
          </div>
      </div>
    </>
  );
}
