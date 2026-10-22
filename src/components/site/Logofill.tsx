import logofill from "@/assets/logo-white.png";

export function Logofill({ className = "" }: { className?: string }) {
  return (
    <img src={logofill} alt="Al Doha 4×4 Acc" width={1280} height={640}
      className={`h-16 w-32 object-contain sm:h-20 sm:w-40 ${className}`} />
  );
}
