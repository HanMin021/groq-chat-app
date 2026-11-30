// Shows a 1-5 star rating, for example "★★★★☆".
export default function Stars({ value }: { value: number }) {
  return (
    <span aria-label={`${value} out of 5 stars`} className="tracking-wider">
      <span className="text-amber-400">{'★'.repeat(value)}</span>
      <span className="text-slate-300 dark:text-slate-600">{'★'.repeat(5 - value)}</span>
    </span>
  );
}
