// Verdict word in a fixed column, styled like the wireframe badges.
const TONE = {
  SAFE: "b-ok", REVIEW: "b-warn", SPAM: "b-bad",
  BEST: "b-best", EXECUTABLE: "b-ok", THIN: "b-warn", ABSURD: "b-bad", "NO ROUTE": "b-neu",
  OK: "b-ok", NARROWED: "b-warn", LOCKOUT: "b-bad",
};

export default function Verdict({ value, title }) {
  const tone = TONE[value] || "b-neu";
  return <span className={"badge " + tone} data-verdict={value} title={title}>{value}</span>;
}
