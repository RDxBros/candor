import { notFound } from "next/navigation";
import { DesignKitPreview } from "./preview";

export default function DesignKitPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DesignKitPreview />;
}
