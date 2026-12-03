export type Question = {
  id: string;
  text: string;
  options: string[];
  topic: string;
  answer_index?: number; // only present in mock mode
};

export type Quiz = { quiz_id: string; subject: string; questions: Question[] };

export type QuizResult = {
  score: number;
  total: number;
  percent: number;
  topics: { topic: string; accuracy: number; status: "weak" | "strong" }[];
};
