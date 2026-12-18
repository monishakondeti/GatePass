import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

// Reached when a signed-in user has no profile row or an unknown role. Deliberately does not call
// getCurrentProfile(), which would redirect back here.
export default function AccountNotSetUp() {
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">Your account is not set up yet</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>You are signed in, but your GatePass profile is missing or has no role assigned.</p>
            <p>Please contact the plant administrator to finish setting up your account.</p>
            <Link href="/auth/login" className="inline-block font-medium text-blue-700 underline-offset-2 hover:underline">
              Back to sign in
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
