import { redirect } from "next/navigation";

export default async function PromptRedirectPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  redirect(`/app/prompts/${slug}`);
}
