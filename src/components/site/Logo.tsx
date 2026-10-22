import logo from "@/assets/logo.png";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <img src={logo} alt="Al Doha 4×4 Acc" width={1280} height={640}
      className={`h-16 w-32 object-contain sm:h-20 sm:w-40 ${className}`} />
  );
}
