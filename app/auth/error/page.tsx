import Link from "next/link";
import { Suspense } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

// Only fixed messages are shown; nothing from the URL is echoed back to the page.
const REASONS: Record<string, string> = {
  link_expired: "This link has expired or has already been used. Request a new one and try again.",
  invalid_link: "This link is not valid. Open the most recent email from GatePass, or request a new link.",
};

async function ErrorContent({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  return (
    <p className="text-sm text-muted-foreground">
      {(reason && REASONS[reason]) || "Something went wrong while signing you in. Please try again."}
    </p>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">Sorry, something went wrong.</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Suspense>
              <ErrorContent searchParams={searchParams} />
            </Suspense>
            <Link href="/auth/login" className="text-sm font-medium text-blue-700 underline-offset-2 hover:underline">
              Back to sign in
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
