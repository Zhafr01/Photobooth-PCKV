import { Link, useLocation } from "react-router-dom";
import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Camera, Home, Image, BookOpen, Menu, X, Frame } from "lucide-react";

export default function Navbar() {
  const location = useLocation();
  const [open, setOpen] = useState(false);

  const links = [
    { to: "/", label: "Beranda", icon: Home },
    { to: "/camera", label: "Kamera", icon: Camera },
    { to: "/photostrip", label: "Bingkai & Stiker", icon: Frame },
    { to: "/gallery", label: "Galeri", icon: Image },
    { to: "/education", label: "Behind the Filter", icon: BookOpen },
  ];

  const isActive = (path: string) => location.pathname === path;

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-[#FFFDF7] border-b-2 border-[#18181B]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
        {/* Brand Wordmark */}
        <Link to="/" className="flex items-center gap-2.5 group shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#F59E0B] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center transition-transform duration-150 group-hover:-translate-y-0.5 group-active:translate-y-0.5">
            <span className="text-xs font-black tracking-tighter text-[#18181B]">IP</span>
          </div>
          <span className="text-base sm:text-lg font-black tracking-tight text-[#18181B]">
            Instant Photo
          </span>
        </Link>

        {/* Desktop Pill Tabs */}
        <div className="hidden md:flex items-center gap-1.5">
          {links.map(({ to, label, icon: Icon }) => {
            const active = isActive(to);
            return (
              <Link
                key={to}
                to={to}
                className={`relative px-3.5 py-1.5 rounded-full border-2 border-[#18181B] flex items-center gap-1.5 text-xs font-bold transition-all ${
                  active
                    ? "bg-[#F59E0B] text-[#18181B] shadow-[2px_2px_0_#18181B]"
                    : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[2px_2px_0_#18181B]"
                }`}
              >
                <Icon size={13} />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>

        {/* Mobile hamburger */}
        <button
          className="md:hidden p-2 rounded-xl text-[#18181B] bg-[#F7E9C6] btn-tactile-sm"
          onClick={() => setOpen(!open)}
          aria-label="Toggle Menu"
        >
          {open ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>

      {/* Mobile menu */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="md:hidden bg-[#FBF5E6] border-t-2 border-[#18181B] overflow-hidden"
          >
            <div className="px-4 py-3 flex flex-col gap-2">
              {links.map(({ to, label, icon: Icon }, i) => {
                const active = isActive(to);
                return (
                  <motion.div
                    key={to}
                    initial={{ x: -10, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    transition={{ delay: i * 0.03 }}
                  >
                    <Link
                      to={to}
                      onClick={() => setOpen(false)}
                      className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-bold border-2 border-[#18181B] transition-all ${
                        active
                          ? "bg-[#F59E0B] text-[#18181B] shadow-[2px_2px_0_#18181B]"
                          : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon size={15} />
                        {label}
                      </span>
                      {active && <span className="w-2 h-2 rounded-full bg-[#18181B]" />}
                    </Link>
                  </motion.div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </nav>
  );
}
