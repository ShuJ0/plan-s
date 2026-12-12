export function Badge({ label }: { label: string }) {
  return (
    <span className="rounded-[10px] bg-gray-500 px-2 text-[16px] font-bold text-white">
      {label}
    </span>
  );
}
