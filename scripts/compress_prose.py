"""Compress explicitly eligible Markdown prose, using local model inference."""
import contextlib
import json
import sys

MODEL = "microsoft/llmlingua-2-bert-base-multilingual-cased-meetingbank"


def main():
    request = json.load(sys.stdin)
    with contextlib.redirect_stdout(sys.stderr):
        from llmlingua import PromptCompressor

        compressor = PromptCompressor(
            model_name=MODEL,
            device_map="cpu",
            use_llmlingua2=True,
        )
        excerpts = [
            compressor.compress_prompt(
                text, rate=request["rate"], force_tokens=["\n", "?", ".", "!", "not", "never"],
                force_reserve_digit=True,
            )["compressed_prompt"]
            for text in request["passages"]
        ]
    json.dump(excerpts, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
