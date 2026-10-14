import logo from "@/assets/al-doha-logo.jpeg.asset.json";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <img src={logo.url} alt="Al Doha 4×4 Acc" width={1280} height={640}
      className={`h-16 w-32 object-contain sm:h-20 sm:w-40 ${className}`} />
  );
}
