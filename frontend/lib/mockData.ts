import { Quiz } from "./types";

export const mockQuiz: Quiz = {
  quiz_id: "demo",
  subject: "Database Management Systems",
  questions: [
    { id: "q1", topic: "Normalization", text: "Which normal form removes partial dependency?", options: ["1NF", "2NF", "3NF", "BCNF"], answer_index: 1 },
    { id: "q2", topic: "SQL", text: "Which clause filters grouped rows?", options: ["WHERE", "GROUP BY", "HAVING", "ORDER BY"], answer_index: 2 },
    { id: "q3", topic: "Transactions", text: "What does the 'I' in ACID stand for?", options: ["Integrity", "Isolation", "Indexing", "Inheritance"], answer_index: 1 },
    { id: "q4", topic: "Normalization", text: "A table in 3NF has no ...", options: ["Transitive dependency", "Primary key", "Foreign key", "Index"], answer_index: 0 },
    { id: "q5", topic: "SQL", text: "Which join returns all rows from the left table?", options: ["INNER", "LEFT", "CROSS", "SELF"], answer_index: 1 },
    { id: "q6", topic: "Transactions", text: "Which command undoes a transaction?", options: ["COMMIT", "SAVEPOINT", "ROLLBACK", "GRANT"], answer_index: 2 },
  ],
};

export const studentSubjects = [
  { name: "Database Management Systems", progress: 72 },
  { name: "Artificial Intelligence", progress: 55 },
  { name: "Analysis & Design of Algorithms", progress: 40 },
];

export const assignedTests = [
  { id: "t1", title: "DBMS Unit 2 Quiz", due: "6 Dec", status: "Pending" },
  { id: "t2", title: "AI Search Techniques", due: "9 Dec", status: "Pending" },
];

export const recentScores = [
  { test: "ADA Unit 1", score: 7, total: 10 },
  { test: "DBMS Practice", score: 4, total: 6 },
  { test: "AI Practice", score: 8, total: 10 },
];

export const classResults = [
  { student: "Student A", score: 9, total: 10 },
  { student: "Student B", score: 6, total: 10 },
  { student: "Student C", score: 4, total: 10 },
  { student: "Student D", score: 8, total: 10 },
  { student: "Student E", score: 5, total: 10 },
];

export const classWeakTopics = [
  { topic: "Transactions", accuracy: 42 },
  { topic: "Normalization", accuracy: 58 },
  { topic: "SQL", accuracy: 76 },
  { topic: "ER Model", accuracy: 83 },
];
