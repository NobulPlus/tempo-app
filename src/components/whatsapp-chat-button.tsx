import { WhatsAppIcon } from "@/components/icons";

const WHATSAPP_NUMBER = "447951630560";
const DEFAULT_MESSAGE = "Hi Tempo! I have a question.";

/** Fixed, every-page WhatsApp entry point so a visitor can reach a human
 * without digging through the footer or FAQ first. Uses WhatsApp's own
 * brand green rather than Tempo's — the icon only reads as "WhatsApp" at a
 * glance if its colour matches what people already recognise everywhere
 * else. */
export function WhatsAppChatButton() {
  const href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(DEFAULT_MESSAGE)}`;

  return (
    <div
      className="fixed bottom-0 right-0 z-[1040] p-4 sm:p-5"
      style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
    >
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat with Tempo on WhatsApp"
        className="group flex h-12 items-center gap-0 rounded-full bg-[#25D366] pl-3 pr-3 text-white shadow-lg shadow-black/20 transition-[gap,padding] hover:gap-2 hover:pr-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366]"
      >
        <WhatsAppIcon size={24} />
        <span className="max-w-0 overflow-hidden whitespace-nowrap text-[13.5px] font-semibold opacity-0 transition-all duration-200 group-hover:max-w-[120px] group-hover:opacity-100">
          Chat with us
        </span>
      </a>
    </div>
  );
}
