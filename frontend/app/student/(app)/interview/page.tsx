import Card from "@/components/Card";

export default function Interview() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">AI Mock Interview</h1>
      <Card>
        <p className="mb-4 text-sm text-slate-600">
          Practise a voice interview with an AI interviewer and get feedback on your answers.
        </p>
        {/* TODO (Sona): embed the ElevenLabs agent here, e.g. the <elevenlabs-convai agent-id="..."> widget
            or a signed-URL session fetched from the backend. */}
        <div className="flex h-40 items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-sm text-slate-400">
          Voice agent will appear here
        </div>
      </Card>
    </div>
  );
}
